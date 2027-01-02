import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("SITE_ORIGIN") ?? "https://jobs-grid.co.ke",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const clean = (value: FormDataEntryValue | null, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
function normalizePhone(value: string): string { let phone = value.replace(/[\\s()-]/g, ""); if (phone.startsWith("0")) phone = "+254" + phone.slice(1); if (phone.startsWith("254")) phone = "+" + phone; return phone; }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });
  const origin = req.headers.get("origin");
  const allowedOrigin = Deno.env.get("SITE_ORIGIN") ?? "https://jobs-grid.co.ke";
  if (origin && origin !== allowedOrigin) return json(403, { error: "Origin not allowed." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json(503, { error: "Application service is not configured yet." });

  let form: FormData;
  try { form = await req.formData(); } catch { return json(400, { error: "Please submit the application form again." }); }
  // Honeypot field for basic bot filtering.
  if (clean(form.get("website"), 200)) return json(200, { ok: true, message: "Application received." });

  const fullName = clean(form.get("full_name"), 160);
  const email = clean(form.get("email"), 254).toLowerCase();
  const phone = clean(form.get("phone"), 40);
  const countryCode = clean(form.get("country_code"), 2).toUpperCase();
  const city = clean(form.get("city"), 120);
  const rawDestinations = clean(form.get("preferred_destinations"), 10000);
  const experience = clean(form.get("experience_summary"), 6000);
  const skills = clean(form.get("skills"), 3000);
  const jobId = clean(form.get("job_id"), 80);
  const idempotencyKey = clean(form.get("idempotency_key"), 36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) return json(422, { error: "Refresh the application form and try again." });
  const idempotencyKey = clean(form.get("idempotency_key"), 36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) return json(422, { error: "Refresh the application form and try again." });
  let preferredDestinations: Array<{ country_code: string; city: string }> = [];
  try {
    const parsed = JSON.parse(rawDestinations || "[]");
    if (!Array.isArray(parsed) || parsed.length > 20) throw new Error("invalid destinations");
    preferredDestinations = parsed.map((item) => {
      if (!item || typeof item !== "object") throw new Error("invalid destination");
      const destinationCode = typeof item.country_code === "string" ? item.country_code.trim().toUpperCase() : "";
      const destinationCity = typeof item.city === "string" ? item.city.trim().slice(0, 120) : "";
      if (!/^[A-Z]{2}$/.test(destinationCode)) throw new Error("invalid destination country");
      return { country_code: destinationCode, city: destinationCity };
    });
    if (new Set(preferredDestinations.map((item) => item.country_code)).size !== preferredDestinations.length) throw new Error("duplicate destination country");
  } catch {
    return json(422, { error: "Choose valid preferred destination countries. Each country can be selected once." });
  }
  const consent = form.get("consent") === "on";
  const cv = form.get("cv");

  if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      phone.length < 7 || !/^[A-Z]{2}$/.test(countryCode) ||
      experience.length < 20 || skills.length < 2 || !consent) {
    return json(422, { error: "Complete all required fields and consent before submitting." });
  }
  if (!(cv instanceof File) || cv.size < 1 || cv.size > 5 * 1024 * 1024) {
    return json(422, { error: "Upload a PDF, DOC, or DOCX CV up to 5 MB." });
  }
  const allowed = new Map([
    ["application/pdf", "pdf"],
    ["application/msword", "doc"],
    ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  ]);
  const extension = allowed.get(cv.type);
  if (!extension || !cv.name.toLowerCase().endsWith("." + extension)) {
    return json(422, { error: "CV must be a PDF, DOC, or DOCX file." });
  }
  if (jobId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) {
    return json(422, { error: "The selected job is invalid. Please choose a job again." });
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const phoneE164 = normalizePhone(phone);
  if (!/^\\+254[17][0-9]{8}$/.test(phoneE164)) return json(422, { error: "Enter the same Kenyan M-Pesa phone number used to pay the applicant fee." });
  const { data: entitlement, error: entitlementError } = await db.from("applicant_fee_entitlements")
    .select("payment_id,phone_e164").eq("normalized_email", email).maybeSingle();
  if (entitlementError) return json(503, { error: "Applicant fee status could not be checked. Please try again." });
  if (!entitlement || entitlement.phone_e164 !== phoneE164) return json(402, { error: "Pay the one-time KSh 3,500 Job-Grid applicant fee before submitting your application." });

  const { data: country, error: countryError } = await db.from("country_options").select("code").eq("code", countryCode).maybeSingle();
  if (countryError || !country) return json(422, { error: "Select a valid country." });
  if (preferredDestinations.length) {
    const codes = preferredDestinations.map((item) => item.country_code);
    const { data: validCountries, error: destinationError } = await db.from("country_options").select("code").in("code", codes);
    if (destinationError || (validCountries ?? []).length !== new Set(codes).size) {
      return json(422, { error: "One or more preferred destination countries are not valid. Please select them from the country list." });
    }
  }

  if (jobId) {
    const { data: job, error: jobError } = await db.from("jobs")
      .select("id,status,published_at,expires_at")
      .eq("id", jobId)
      .eq("status", "published")
      .maybeSingle();
    const now = Date.now();
    const publishedAt = job?.published_at ? Date.parse(job.published_at) : null;
    const expiresAt = job?.expires_at ? Date.parse(job.expires_at) : null;
    const eligible = !!job &&
      (!job.published_at || (Number.isFinite(publishedAt) && publishedAt <= now)) &&
      (!job.expires_at || (Number.isFinite(expiresAt) && expiresAt > now));
    if (jobError || !eligible) return json(422, { error: "This vacancy is no longer accepting applications. You can submit a general candidate profile instead." });
  }

  const { data: reservation, error: reservationError } = await db.rpc("reserve_candidate_application_submission", {
    p_email: email,
    p_idempotency_key: idempotencyKey,
  });
  if (reservationError) return json(503, { error: "Application service is temporarily unavailable. Please retry with the same form." });
  if (reservation?.rate_limited) return json(429, { error: "We have received several applications from this email recently. Please wait before submitting again." });
  if (reservation?.in_progress) return json(409, { error: "This application is already being processed. Please wait briefly and retry this same submission." });
  if (reservation?.duplicate && reservation?.ok) return json(200, { ok: true, duplicate: true, message: "Your application has already been received." });
  if (!reservation?.ok || !reservation?.reserved) return json(503, { error: "We could not reserve this application. Please retry." });

  // Stable per-attempt path: retries replace the same private object instead of orphaning duplicates.
  const storagePath = "candidate-submissions/" + idempotencyKey + "." + extension;
  const { error: uploadError } = await db.storage.from("candidate-cvs").upload(storagePath, cv, {
    contentType: cv.type,
    upsert: true,
  });
  if (uploadError) {
    await db.rpc("release_candidate_application_submission", { p_email: email, p_idempotency_key: idempotencyKey });
    return json(503, { error: "We could not securely store your CV. Please try again later." });
  }

  const { data: completion, error: completionError } = await db.rpc("complete_candidate_application_submission", {
    p_email: email,
    p_idempotency_key: idempotencyKey,
    p_applicant_fee_payment_id: entitlement.payment_id,
    p_job_id: jobId || null,
    p_full_name: fullName,
    p_phone: phone,
    p_country_code: countryCode,
    p_city: city || null,
    p_preferred_destinations: preferredDestinations,
    p_experience_summary: experience,
    p_skills: skills,
    p_cv_storage_path: storagePath,
    p_consent_at: new Date().toISOString(),
  });
  // A transport failure is ambiguous: preserve the CV because the transaction may have committed.
  if (completionError) return json(503, { error: "We could not confirm the application result. Retry this same submission; do not start a new one." });
  if (!completion?.ok) {
    await db.storage.from("candidate-cvs").remove([storagePath]);
    await db.rpc("release_candidate_application_submission", { p_email: email, p_idempotency_key: idempotencyKey });
    return json(503, { error: "We could not save your application. Please try again." });
  }
  if (completion.duplicate) {
    await db.storage.from("candidate-cvs").remove([storagePath]);
    return json(200, { ok: true, duplicate: true, message: "Your application has already been received." });
  }
  return json(201, { ok: true, message: "Your application has been received by Job Grid. Our recruitment team will review your profile." });
});
