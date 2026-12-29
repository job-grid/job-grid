import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/index.js";

const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key"
};
const id = "9f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const actor = "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const application = {
  id, job_id: "7f8f4c3d-2a1b-4c5d-8e6f-1234567890ab",
  full_name: "Synthetic Candidate", email: "candidate@example.test",
  phone: "000000000", country_code: "KE", city: "Nairobi",
  preferred_destinations: ["Kenya"], experience_summary: "Synthetic experience",
  skills: "Testing", status: "submitted",
  submitted_at: "2026-12-29T10:20:30.000Z",
  updated_at: "2026-12-29T10:20:30.000Z", has_cv: true
};

function setup({ authResult = { allowed: true, principal: { sub: actor }, roles: ["reviewer"] },
  upstream = new Response(JSON.stringify(application), { status: 200, headers: { "content-type": "application/json" } }) } = {}) {
  const calls = [];
  const handler = createWorker({
    createAuth: () => ({ authorize: async (_request, capability) => {
      assert.equal(capability, "applications:read");
      return authResult;
    }}),
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return upstream;
    }
  });
  return { handler, calls };
}

function get() {
  return new Request("https://manager-api.example.test/api/applications/" + id);
}

test("detail read uses the atomic audit RPC and returns only its allowlisted result", async () => {
  const { handler, calls } = setup();
  const response = await handler.fetch(get(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.deepEqual(body.application, application);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, "/rest/v1/rpc/manager_staff_application_read_detail");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    p_actor_id: actor, p_application_id: id
  });
  assert.equal(calls[0].options.headers.apikey, env.SUPABASE_SECRET_KEY);
});

test("detail endpoint denies insufficient staff before database access", async () => {
  const { handler, calls } = setup({
    authResult: { allowed: false, principal: { sub: actor }, roles: ["unknown"] }
  });
  const response = await handler.fetch(get(), env);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("detail endpoint maps missing application and unavailable audit RPC safely", async () => {
  const missing = setup({ upstream: new Response(JSON.stringify({ code: "P0002" }), {
    status: 404, headers: { "content-type": "application/json" }
  }) });
  const missingResponse = await missing.handler.fetch(get(), env);
  assert.equal(missingResponse.status, 404);
  assert.deepEqual(await missingResponse.json(), { error: "application_not_found" });

  const notReady = setup({ upstream: new Response(JSON.stringify({ code: "PGRST202" }), {
    status: 404, headers: { "content-type": "application/json" }
  }) });
  const notReadyResponse = await notReady.handler.fetch(get(), env);
  assert.equal(notReadyResponse.status, 503);
  assert.deepEqual(await notReadyResponse.json(), { error: "application_audit_service_not_ready" });
});

test("detail endpoint rejects malformed IDs and non-GET methods", async () => {
  const { handler, calls } = setup();
  const malformed = await handler.fetch(new Request("https://manager-api.example.test/api/applications/not-a-uuid"), env);
  assert.equal(malformed.status, 503);
  const method = await handler.fetch(new Request("https://manager-api.example.test/api/applications/" + id, { method: "DELETE" }), env);
  assert.equal(method.status, 405);
  assert.equal(calls.length, 0);
});

test("detail endpoint fails closed on malformed RPC response", async () => {
  const { handler } = setup({ upstream: new Response(JSON.stringify({ id: "wrong", has_cv: true }), {
    status: 200, headers: { "content-type": "application/json" }
  }) });
  const response = await handler.fetch(get(), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "application_response_invalid" });
});
