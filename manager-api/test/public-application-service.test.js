import test from "node:test";
import assert from "node:assert/strict";
import { submitPublicApplication } from "../src/public-application-service.js";

const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key",
};
const fields = {
  fullName: "Synthetic Candidate",
  email: "candidate@example.test",
  phone: "+254700000000",
  countryCode: "KE",
  city: "Kakamega",
  preferredDestinations: [{ country_code: "CA", city: "Toronto" }],
  experience: "Synthetic experience summary for automated tests.",
  skills: "Communication and teamwork",
  jobId: null,
  cv: {
    bytes: Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]),
    filename: "candidate.pdf",
    contentType: "application/pdf",
    extension: "pdf",
  },
};

function response(body, status = 200) {
  return new Response(body === null ? null : JSON.stringify(body), { status });
}

function createFetch({ failInsert = false, failCleanup = false, throwInsert = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, options });
    if (parsed.pathname === "/rest/v1/country_options") {
      return response(parsed.searchParams.get("code").startsWith("in.")
        ? [{ code: "CA" }] : [{ code: "KE" }]);
    }
    if (parsed.pathname === "/rest/v1/jobs") return response([]);
    if (parsed.pathname === "/rest/v1/candidate_applications" && options.method === "GET") {
      return response([]);
    }
    if (parsed.pathname.startsWith("/storage/v1/object/candidate-cvs/") && options.method === "POST") {
      return response({});
    }
    if (parsed.pathname === "/rest/v1/candidate_applications" && options.method === "POST") {
      if (throwInsert) throw new Error("synthetic network timeout after request");
      return failInsert ? response({ message: "synthetic failure" }, 500) : response(null, 201);
    }
    if (parsed.pathname === "/storage/v1/object/candidate-cvs" && options.method === "DELETE") {
      return failCleanup ? response({ message: "cleanup failed" }, 500) : response({});
    }
    throw new Error("unexpected synthetic request " + parsed.pathname + " " + options.method);
  };
  return { fetchImpl, calls };
}

test("uploads CV privately then inserts application without returning personal data", async () => {
  const { fetchImpl, calls } = createFetch();
  const result = await submitPublicApplication({
    fields, env, fetchImpl, now: () => Date.parse("2026-12-30T10:00:00Z"),
    randomUUID: () => "00000000-0000-4000-8000-000000000001",
  });
  assert.deepEqual(result, { ok: true, status: 201 });
  const upload = calls.find(call => call.options.method === "POST" &&
    call.url.pathname.startsWith("/storage/v1/object/candidate-cvs/"));
  const insert = calls.find(call => call.url.pathname === "/rest/v1/candidate_applications" &&
    call.options.method === "POST");
  assert.ok(upload);
  assert.ok(insert);
  assert.ok(calls.indexOf(upload) < calls.indexOf(insert));
  assert.equal(upload.options.headers["x-upsert"], "false");
  assert.equal(upload.options.headers.apikey, env.SUPABASE_SECRET_KEY);
  assert.equal(JSON.parse(insert.options.body).cv_storage_path,
    "2026-12-30/00000000-0000-4000-8000-000000000001.pdf");
});

test("removes the uploaded CV if application insertion fails", async () => {
  const { fetchImpl, calls } = createFetch({ failInsert: true });
  const result = await submitPublicApplication({ fields, env, fetchImpl });
  assert.deepEqual(result, { ok: false, status: 503, error: "application_save_failed" });
  assert.ok(calls.some(call => call.options.method === "DELETE" &&
    call.url.pathname === "/storage/v1/object/candidate-cvs"));
});

test("rejects missing secret configuration without making upstream requests", async () => {
  let calls = 0;
  const result = await submitPublicApplication({
    fields, env: { SUPABASE_URL: env.SUPABASE_URL },
    fetchImpl: async () => { calls++; throw new Error("must not call"); },
  });
  assert.deepEqual(result, { ok: false, status: 503, error: "application_service_not_configured" });
  assert.equal(calls, 0);
});

test("does not expose CV storage path or applicant details in the response", async () => {
  const { fetchImpl } = createFetch();
  const result = await submitPublicApplication({ fields, env, fetchImpl });
  assert.deepEqual(Object.keys(result).sort(), ["ok", "status"]);
});

test("does not delete a CV when the application insert outcome is ambiguous", async () => {
  const { fetchImpl, calls } = createFetch({ throwInsert: true });
  const result = await submitPublicApplication({ fields, env, fetchImpl });
  assert.deepEqual(result, { ok: false, status: 503, error: "application_service_unavailable" });
  assert.ok(calls.some(call => call.options.method === "POST" &&
    call.url.pathname === "/rest/v1/candidate_applications"));
  assert.equal(calls.some(call => call.options.method === "DELETE"), false);
});
