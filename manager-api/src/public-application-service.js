const MAX_UPSTREAM_RESPONSE_BYTES = 32 * 1024;
const UPSTREAM_TIMEOUT_MS = 8_000;

function makeBaseUrl(value) {
  let base;
  try { base = new URL(value); } catch { throw new Error("invalid_supabase_url"); }
  if (base.protocol !== "https:" || !base.hostname.endsWith(".supabase.co") ||
      base.username || base.password || base.search || base.hash) {
    throw new Error("invalid_supabase_url");
  }
  return base;
}

async function readSmallJson(response) {
  if (!response || !response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_UPSTREAM_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("upstream_response_too_large");
      }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch { throw new Error("invalid_upstream_response"); }
}

/**
 * Server-side submission service. The secret key is read only from Worker
 * bindings. CV bytes are uploaded directly to the private bucket; no public
 * URL or CV contents are returned to the browser.
 */
export async function submitPublicApplication({
  fields,
  env,
  fetchImpl = fetch,
  now = () => Date.now(),
  randomUUID = () => crypto.randomUUID(),
}) {
  let base;
  try { base = makeBaseUrl(env?.SUPABASE_URL); } catch {
    return { ok: false, status: 503, error: "application_service_not_configured" };
  }
  const secretKey = env?.SUPABASE_SECRET_KEY;
  if (typeof secretKey !== "string" || !secretKey.startsWith("sb_secret_")) {
    return { ok: false, status: 503, error: "application_service_not_configured" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  const headers = { apikey: secretKey, accept: "application/json" };
  let uploadedPath = null;
  let insertAttempted = false;

  const call = async (path, options = {}) => fetchImpl(new URL(path, base).href, {
    method: options.method || "GET",
    ...options,
    redirect: "error",
    signal: controller.signal,
    headers: { ...headers, ...(options.headers || {}) },
  });

  try {
    const countryQuery = new URL("/rest/v1/country_options", base);
    countryQuery.searchParams.set("select", "code");
    countryQuery.searchParams.set("code", "eq." + fields.countryCode);
    countryQuery.searchParams.set("limit", "2");
    const countryResponse = await call(countryQuery.pathname + countryQuery.search);
    if (!countryResponse.ok) return { ok: false, status: 503, error: "application_validation_unavailable" };
    const countryRows = await readSmallJson(countryResponse);
    if (!Array.isArray(countryRows) || countryRows.length !== 1) {
      return { ok: false, status: 422, error: "invalid_country" };
    }

    if (fields.preferredDestinations.length) {
      const destinationQuery = new URL("/rest/v1/country_options", base);
      destinationQuery.searchParams.set("select", "code");
      destinationQuery.searchParams.set(
        "code",
        "in.(" + fields.preferredDestinations.map(item => item.country_code).join(",") + ")",
      );
      destinationQuery.searchParams.set("limit", "21");
      const destinationResponse = await call(destinationQuery.pathname + destinationQuery.search);
      if (!destinationResponse.ok) return { ok: false, status: 503, error: "application_validation_unavailable" };
      const destinationRows = await readSmallJson(destinationResponse);
      if (!Array.isArray(destinationRows) || destinationRows.length !== fields.preferredDestinations.length) {
        return { ok: false, status: 422, error: "invalid_preferred_destinations" };
      }
    }

    if (fields.jobId) {
      const jobQuery = new URL("/rest/v1/jobs", base);
      jobQuery.searchParams.set("select", "id,status,published_at,expires_at");
      jobQuery.searchParams.set("id", "eq." + fields.jobId);
      jobQuery.searchParams.set("status", "eq.published");
      jobQuery.searchParams.set("limit", "2");
      const jobResponse = await call(jobQuery.pathname + jobQuery.search);
      if (!jobResponse.ok) return { ok: false, status: 503, error: "application_validation_unavailable" };
      const jobs = await readSmallJson(jobResponse);
      const job = Array.isArray(jobs) && jobs.length === 1 ? jobs[0] : null;
      const publishedAt = job?.published_at ? Date.parse(job.published_at) : null;
      const expiresAt = job?.expires_at ? Date.parse(job.expires_at) : null;
      const eligible = !!job &&
        (!job.published_at || (Number.isFinite(publishedAt) && publishedAt <= now())) &&
        (!job.expires_at || (Number.isFinite(expiresAt) && expiresAt > now()));
      if (!eligible) return { ok: false, status: 422, error: "job_not_accepting_applications" };
    }

    const recentQuery = new URL("/rest/v1/candidate_applications", base);
    recentQuery.searchParams.set("select", "id");
    recentQuery.searchParams.set("email", "eq." + fields.email);
    recentQuery.searchParams.set("submitted_at", "gte." + new Date(now() - 60 * 60 * 1000).toISOString());
    recentQuery.searchParams.set("limit", "4");
    const recentResponse = await call(recentQuery.pathname + recentQuery.search);
    if (!recentResponse.ok) return { ok: false, status: 503, error: "application_validation_unavailable" };
    const recentRows = await readSmallJson(recentResponse);
    if (!Array.isArray(recentRows) || recentRows.length > 3) {
      return { ok: false, status: 429, error: "application_rate_limited" };
    }

    const extension = fields.cv.extension;
    const storagePath = new Date(now()).toISOString().slice(0, 10) + "/" + randomUUID() + "." + extension;
    const encodedPath = storagePath.split("/").map(encodeURIComponent).join("/");
    const uploadResponse = await call("/storage/v1/object/candidate-cvs/" + encodedPath, {
      method: "POST",
      headers: {
        "content-type": fields.cv.contentType,
        "x-upsert": "false",
      },
      body: fields.cv.bytes,
    });
    if (!uploadResponse.ok) {
      return { ok: false, status: 503, error: "cv_storage_unavailable" };
    }
    uploadedPath = storagePath;

    insertAttempted = true;
    const insertResponse = await call("/rest/v1/candidate_applications", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        job_id: fields.jobId,
        full_name: fields.fullName,
        email: fields.email,
        phone: fields.phone,
        country_code: fields.countryCode,
        city: fields.city || null,
        preferred_destinations: fields.preferredDestinations,
        experience_summary: fields.experience,
        skills: fields.skills,
        cv_storage_path: storagePath,
        consent_at: new Date(now()).toISOString(),
      }),
    });

    if (!insertResponse.ok) {
      // Best-effort cleanup. If it fails, the path is never returned and a
      // scheduled orphan cleanup process must reconcile it before cutover.
      await call("/storage/v1/object/candidate-cvs", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prefixes: [uploadedPath] }),
      }).catch(() => null);
      uploadedPath = null;
      return { ok: false, status: 503, error: "application_save_failed" };
    }

    return { ok: true, status: 201 };
  } catch {
    if (uploadedPath && !insertAttempted) {
      await call("/storage/v1/object/candidate-cvs", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prefixes: [uploadedPath] }),
      }).catch(() => null);
    }
    return { ok: false, status: 503, error: "application_service_unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
