import { readBoundedRequestBody, MAX_PUBLIC_APPLICATION_MULTIPART_BYTES } from "./bounded-body.js";
import { validateCvFile } from "./cv-validation.js";

const MAX_CV_BYTES = 5 * 1024 * 1024;
const ALLOWED_FIELDS = new Set([
  "website", "full_name", "email", "phone", "country_code", "city",
  "preferred_destinations", "experience_summary", "skills", "job_id",
  "consent", "cv",
]);

function isFile(value) {
  return value && typeof value === "object" &&
    typeof value.arrayBuffer === "function" &&
    typeof value.name === "string" &&
    typeof value.type === "string" &&
    typeof value.size === "number";
}

/**
 * Parse a bounded multipart application request only after its complete byte
 * stream has been capped. Returns normalized fields and validated CV bytes;
 * it performs no database or storage writes.
 */
export async function parsePublicApplicationMultipart(request) {
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data\s*;\s*boundary=/i.test(contentType)) {
    return { ok: false, status: 415, error: "multipart_required" };
  }

  let bytes;
  try {
    bytes = await readBoundedRequestBody(request, MAX_PUBLIC_APPLICATION_MULTIPART_BYTES);
  } catch (error) {
    return {
      ok: false,
      status: error?.message === "request_body_too_large" ? 413 : 400,
      error: error?.message === "request_body_too_large" ? "request_too_large" : "invalid_request",
    };
  }

  let form;
  try {
    const replay = new Request(request.url, {
      method: "POST",
      headers: { "content-type": contentType },
      body: bytes,
    });
    form = await replay.formData();
  } catch {
    return { ok: false, status: 400, error: "invalid_multipart" };
  }

  for (const key of form.keys()) {
    if (!ALLOWED_FIELDS.has(key)) {
      return { ok: false, status: 422, error: "unexpected_form_field" };
    }
    if (form.getAll(key).length !== 1) {
      return { ok: false, status: 422, error: "duplicate_form_field" };
    }
  }

  const clean = (key, max) => {
    const value = form.get(key);
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  };

  // Match the existing public endpoint: bots tripping the honeypot receive
  // a neutral success response before normal fields or CV are required.
  if (clean("website", 200)) {
    return { ok: true, honeypot: true };
  }

  const cv = form.get("cv");
  if (!isFile(cv) || cv.size < 1 || cv.size > MAX_CV_BYTES) {
    return { ok: false, status: 422, error: "invalid_cv_size" };
  }

  let cvBytes;
  try {
    cvBytes = new Uint8Array(await cv.arrayBuffer());
  } catch {
    return { ok: false, status: 422, error: "invalid_cv_file" };
  }
  const cvCheck = validateCvFile({
    bytes: cvBytes,
    filename: cv.name,
    contentType: cv.type,
  });
  if (!cvCheck.ok) {
    return { ok: false, status: 422, error: cvCheck.error };
  }

  const fullName = clean("full_name", 160);
  const email = clean("email", 254).toLowerCase();
  const phone = clean("phone", 40);
  const countryCode = clean("country_code", 2).toUpperCase();
  const city = clean("city", 120);
  const rawDestinations = clean("preferred_destinations", 10_000);
  const experience = clean("experience_summary", 6_000);
  const skills = clean("skills", 3_000);
  const jobId = clean("job_id", 80);
  const consent = form.get("consent") === "on";

  if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      phone.length < 7 || !/^[A-Z]{2}$/.test(countryCode) ||
      experience.length < 20 || skills.length < 2 || !consent) {
    return { ok: false, status: 422, error: "invalid_application_fields" };
  }

  let preferredDestinations;
  try {
    const parsed = JSON.parse(rawDestinations || "[]");
    if (!Array.isArray(parsed) || parsed.length > 20) throw new Error();
    preferredDestinations = parsed.map(item => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error();
      const code = typeof item.country_code === "string" ? item.country_code.trim().toUpperCase() : "";
      const destinationCity = typeof item.city === "string" ? item.city.trim().slice(0, 120) : "";
      if (!/^[A-Z]{2}$/.test(code)) throw new Error();
      return { country_code: code, city: destinationCity };
    });
    if (new Set(preferredDestinations.map(item => item.country_code)).size !== preferredDestinations.length) {
      throw new Error();
    }
  } catch {
    return { ok: false, status: 422, error: "invalid_preferred_destinations" };
  }

  if (jobId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) {
    return { ok: false, status: 422, error: "invalid_job_id" };
  }

  return {
    ok: true,
    honeypot: false,
    fields: {
      fullName, email, phone, countryCode, city,
      preferredDestinations, experience, skills, jobId: jobId || null,
      cv: { bytes: cvBytes, filename: cv.name, contentType: cvCheck.contentType, extension: cvCheck.extension },
    },
  };
}
