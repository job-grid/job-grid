import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const allowedOrigin = Deno.env.get("SITE_ORIGIN") ?? "https://jobs-grid.co.ke";
const corsHeaders = {
  "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin",
};
const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const PAGE_SIZE = 25;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const decodeCursor = (value: string) => {
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    if (!parsed || typeof parsed.submitted_at !== "string" || typeof parsed.id !== "string") return null;
    const time = Date.parse(parsed.submitted_at);
    if (!Number.isFinite(time) || parsed.submitted_at.length > 40 || !/^\\d{4}-\\d{2}-\\d{2}T/.test(parsed.submitted_at) || !UUID_RE.test(parsed.id)) return null;
    return { submitted_at: parsed.submitted_at, id: parsed.id };
  } catch { return null; }
};
const encodeCursor = (submitted_at: string, id: string) =>
  btoa(JSON.stringify({ submitted_at, id })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!["GET", "POST"].includes(req.method)) return json(405, { error: "Method not allowed." });
  const origin = req.headers.get("origin");
  if (origin && origin !== allowedOrigin) return json(403, { error: "Origin not allowed." });
  const authorization = req.headers.get("authorization") ?? "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json(401, { error: "Sign in with an authorized Job Grid staff account." });

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json(503, { error: "Staff service is not configured." });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData.user) return json(401, { error: "Your session is invalid. Please sign in again." });
  const userId = userData.user.id;
  const { data: roleRows, error: roleError } = await admin.from("staff_roles").select("role").eq("user_id", userId);
  if (roleError) return json(503, { error: "Could not verify staff permissions." });
  const roles = (roleRows ?? []).map((row) => row.role);
  if (!roles.some((role) => ["reviewer", "publisher", "system_admin", "auditor"].includes(role))) {
    return json(403, { error: "This account does not have recruitment-review permission." });
  }

  if (req.method === "GET") {
    const params = new URL(req.url).searchParams;
    const rawCursor = params.get("cursor");
    const cursor = rawCursor ? decodeCursor(rawCursor) : null;
    if (rawCursor && !cursor) return json(400, { error: "Invalid application page cursor. Reload the application list." });
    let query = admin.from("candidate_applications")
      .select("id,job_id,full_name,email,phone,country_code,city,preferred_destinations,experience_summary,skills,cv_storage_path,status,submitted_at,updated_at")
      .order("submitted_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
    if (cursor) {
      query = query.or("submitted_at.lt." + cursor.submitted_at + ",and(submitted_at.eq." + cursor.submitted_at + ",id.lt." + cursor.id + ")");
    }
    const { data, error } = await query;
    if (error) return json(503, { error: "Could not load applications." });
    const rows = data ?? [];
    const hasMore = rows.length > PAGE_SIZE;
    const page = rows.slice(0, PAGE_SIZE);
    const last = page[page.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.submitted_at, last.id) : null;
    const applications = page.map(({ cv_storage_path, ...application }) => ({ ...application, has_cv: Boolean(cv_storage_path) }));
    return json(200, { applications, next_cursor: nextCursor, page_size: PAGE_SIZE, roles });
  }

  if (!roles.some((role) => ["reviewer", "publisher", "system_admin"].includes(role))) {
    return json(403, { error: "Your role is read-only." });
  }
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(400, { error: "Invalid request." }); }
  const id = typeof body.id === "string" ? body.id : "";
  const action = typeof body.action === "string" ? body.action : "";
  if (!UUID_RE.test(id)) return json(422, { error: "Invalid application ID." });

  if (action === "cv") {
    if (!roles.includes("reviewer") && !roles.includes("system_admin")) return json(403, { error: "Reviewer permission is required to access candidate CVs." });
    try {
      const { data: application, error } = await admin.from("candidate_applications").select("cv_storage_path").eq("id", id).maybeSingle();
      if (error || !application?.cv_storage_path) return json(404, { error: "Candidate CV not found." });
      const { data, error: signError } = await admin.storage.from("candidate-cvs").createSignedUrl(application.cv_storage_path, 60);
      if (signError || !data?.signedUrl) return json(503, { error: "Could not create a secure CV link." });
      const { error: auditError } = await admin.from("audit_logs").insert({
        actor_id: userId, action: "candidate_cv_accessed", entity_type: "candidate_application",
        entity_id: id, details: { expires_in_seconds: 60 },
      });
      if (auditError) return json(503, { error: "Secure CV access could not be audited. Please try again." });
      return json(200, { url: data.signedUrl });
    } catch {
      return json(503, { error: "Secure CV access could not be completed and audited. Please try again." });
    }
  }

  const validStatuses = ["submitted", "under_review", "shortlisted", "matched", "referred", "interview", "placed", "rejected", "withdrawn"];
  if (action === "status") {
    const status = typeof body.status === "string" ? body.status : "";
    const expectedStatus = typeof body.expected_status === "string" ? body.expected_status : "";
    if (!validStatuses.includes(status)) return json(422, { error: "Invalid application status." });
    if (!validStatuses.includes(expectedStatus)) return json(422, { error: "Refresh the application before changing its status." });
    try {
      const { data, error } = await admin.rpc("staff_application_audited_mutation", {
        p_actor_id: userId, p_application_id: id, p_action: "status", p_status: status,
        p_note: null, p_expected_status: expectedStatus,
      });
      if (error) return json(503, { error: "Could not update application status and record its audit entry." });
      if (data?.conflict) return json(409, {
        error: "This application was updated by another staff member. Refresh before making another change.",
        conflict: true, current_status: data.current_status,
      });
      if (!data?.ok) return json(503, { error: "Could not confirm the application status update." });
      return json(200, { ok: true });
    } catch {
      return json(503, { error: "Could not confirm the status update. Refresh the application before retrying." });
    }
  }
  if (action === "note") {
    if (!roles.includes("reviewer") && !roles.includes("system_admin")) return json(403, { error: "Reviewer permission is required to add internal notes." });
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length < 1 || note.length > 5000) return json(422, { error: "Internal note must be 1–5000 characters." });
    try {
      const { data, error } = await admin.rpc("staff_application_audited_mutation", {
        p_actor_id: userId, p_application_id: id, p_action: "note", p_status: null, p_note: note,
      });
      if (error || !data?.ok) return json(503, { error: "Could not save the internal note and record its audit entry." });
      return json(200, { ok: true });
    } catch {
      return json(503, { error: "Could not confirm the internal note. Refresh the application before retrying." });
    }
  }
  return json(422, { error: "Unsupported action." });
});
