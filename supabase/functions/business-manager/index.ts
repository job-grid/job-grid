import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

const origin = Deno.env.get("SITE_ORIGIN") ?? "https://job-grid.co.ke";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Vary": "Origin",
};
const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const uuid = (value: string | null) => Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "GET") return json(405, { error: "Method not allowed." });
  const requestOrigin = req.headers.get("origin");
  if (requestOrigin && requestOrigin !== origin) return json(403, { error: "Origin not allowed." });

  const token = (req.headers.get("authorization") ?? "").match(/^Bearer\\s+(.+)$/i)?.[1];
  if (!token) return json(401, { error: "Sign in to access Business Manager." });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json(503, { error: "Business Manager service is not configured." });

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth.user) return json(401, { error: "Session invalid. Sign in again." });
  const userId = auth.user.id;

  const { data: staffRows, error: staffError } = await db.from("staff_roles")
    .select("role").eq("user_id", userId);
  if (staffError) return json(503, { error: "Could not verify staff permissions." });
  const staffRoles = (staffRows ?? []).map((row) => row.role);
  const isStaffReader = staffRoles.some((role) => ["system_admin", "reviewer", "auditor"].includes(role));
  const isSystemAdmin = staffRoles.includes("system_admin");

  const params = new URL(req.url).searchParams;
  const rawLimit = Number(params.get("limit") ?? "25");
  const rawOffset = Number(params.get("offset") ?? "0");
  const employerId = params.get("employer_id");
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100 ||
      !Number.isInteger(rawOffset) || rawOffset < 0 || rawOffset > 1000000) {
    return json(422, { error: "Use a limit from 1 to 100 and a non-negative offset." });
  }
  if (employerId && !uuid(employerId)) return json(422, { error: "Choose a valid employer organisation." });

  // Resolve the caller's tenant scope before any CRM data query. Staff readers can
  // inspect all organisations; employers can only access active memberships.
  let allowedIds: string[] | null = null;
  if (!isStaffReader) {
    const { data: memberships, error: membershipError } = await db.from("employer_memberships")
      .select("employer_id").eq("user_id", userId).eq("membership_status", "active");
    if (membershipError) return json(503, { error: "Could not verify employer membership." });
    allowedIds = [...new Set((memberships ?? []).map((row) => row.employer_id))];
    if (!allowedIds.length) return json(403, { error: "No active employer organisation access was found." });
  }

  if (employerId) {
    if (allowedIds && !allowedIds.includes(employerId)) return json(404, { error: "Employer organisation not found." });
    const { data: organisation, error } = await db.from("employer_organizations")
      .select("id,legal_name,display_name,website,country_code,region,city,industry,company_size,verification_status,created_at,updated_at")
      .eq("id", employerId).maybeSingle();
    if (error) return json(503, { error: "Could not load employer organisation." });
    if (!organisation) return json(404, { error: "Employer organisation not found." });

    const [contactsResult, linksResult] = await Promise.all([
      db.from("employer_contacts").select("id,contact_name,email,phone,job_title,is_primary,created_at")
        .eq("employer_id", employerId).order("is_primary", { ascending: false }).order("created_at", { ascending: false }),
      db.from("employer_job_links").select("id,job_id,relationship_status,created_at")
        .eq("employer_id", employerId).order("created_at", { ascending: false }).limit(100),
    ]);
    if (contactsResult.error || linksResult.error) return json(503, { error: "Could not load private employer details." });

    // Audit before returning contact PII. Do not include contact values in audit details.
    if ((contactsResult.data ?? []).length) {
      const { error: auditError } = await db.from("audit_logs").insert({
        actor_id: userId, action: "employer_crm_contacts_viewed",
        entity_type: "employer_organization", entity_id: employerId,
        details: { contact_count: contactsResult.data.length },
      });
      if (auditError) return json(503, { error: "Private contact access could not be audited. Try again." });
    }
    return json(200, {
      organisation,
      contacts: contactsResult.data ?? [],
      job_links: linksResult.data ?? [],
      permissions: { staff: isStaffReader, can_manage: isSystemAdmin },
    });
  }

  let query = db.from("employer_organizations")
    .select("id,legal_name,display_name,country_code,region,city,industry,company_size,verification_status,created_at,updated_at", { count: "exact" })
    .order("created_at", { ascending: false }).range(rawOffset, rawOffset + rawLimit - 1);
  if (allowedIds) query = query.in("id", allowedIds);
  const { data, error, count } = await query;
  if (error) return json(503, { error: "Could not load employer organisations." });
  const organisations = data ?? [];
  const total = count ?? rawOffset + organisations.length;
  return json(200, {
    organisations,
    pagination: { limit: rawLimit, offset: rawOffset, total, has_more: rawOffset + organisations.length < total },
    permissions: { staff: isStaffReader, can_manage: isSystemAdmin },
  });
});
