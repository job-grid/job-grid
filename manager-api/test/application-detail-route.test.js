import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/index.js";

const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key"
};
const id = "9f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const row = {
  id, job_id: "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab",
  full_name: "Synthetic Candidate", email: "candidate@example.test",
  phone: "000000000", country_code: "KE", city: "Nairobi",
  preferred_destinations: ["Kenya"], experience_summary: "Synthetic experience",
  skills: "Testing", cv_storage_path: "private-applications/private.pdf",
  status: "submitted", submitted_at: "2026-12-29T10:20:30.000Z",
  updated_at: "2026-12-29T10:20:30.000Z"
};

function setup({ authResult = { allowed: true, principal: { sub: "synthetic-user" }, roles: ["reviewer"] }, data = [row], status = 200 } = {}) {
  const calls = [];
  const handler = createWorker({
    createAuth: () => ({ authorize: async (_request, capability) => {
      assert.equal(capability, "applications:read");
      return authResult;
    }}),
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    }
  });
  return { handler, calls };
}

test("detail endpoint returns only the allowlisted application and a CV presence flag", async () => {
  const { handler, calls } = setup();
  const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications/" + id), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.application.id, id);
  assert.equal(body.application.has_cv, true);
  assert.equal("cv_storage_path" in body.application, false);
  assert.equal(JSON.stringify(body).includes("private-applications"), false);
  assert.equal("roles" in body, false);
  const query = new URL(calls[0].url);
  assert.equal(query.pathname, "/rest/v1/candidate_applications");
  assert.equal(query.searchParams.get("id"), "eq." + id);
  assert.equal(query.searchParams.get("limit"), "2");
  assert.equal(calls[0].options.headers.apikey, env.SUPABASE_SECRET_KEY);
});

test("detail endpoint denies insufficient staff before database access", async () => {
  const { handler, calls } = setup({
    authResult: { allowed: false, principal: { sub: "synthetic-user" }, roles: ["auditor"] }
  });
  const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications/" + id), env);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("detail endpoint returns not found for an absent application", async () => {
  const { handler } = setup({ data: [] });
  const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications/" + id), env);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "application_not_found" });
});

test("detail endpoint rejects malformed IDs and non-GET methods", async () => {
  const { handler, calls } = setup();
  const malformed = await handler.fetch(new Request("https://manager-api.example.test/api/applications/not-a-uuid"), env);
  assert.equal(malformed.status, 503);
  const method = await handler.fetch(new Request("https://manager-api.example.test/api/applications/" + id, { method: "DELETE" }), env);
  assert.equal(method.status, 405);
  assert.equal(calls.length, 0);
});

test("detail endpoint fails closed on upstream and row-shape errors", async () => {
  for (const options of [{ status: 500 }, { data: [{ ...row, cv_storage_path: 123 }] }]) {
    const { handler } = setup(options);
    const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications/" + id), env);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});
