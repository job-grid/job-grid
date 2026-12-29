import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/index.js";

const appId = "9f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const actorId = "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key"
};

function setup({ role = "reviewer", allowed = true, actor = actorId, upstream = new Response(null, { status: 204 }) } = {}) {
  const calls = [];
  const handler = createWorker({
    createAuth: () => ({ authorize: async (_request, capability) => {
      assert.equal(capability, "applications:update");
      return { allowed, principal: { sub: actor }, roles: [role] };
    }}),
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return upstream;
    }
  });
  return { handler, calls };
}

function post(body = { status: "under_review" }, headers = {}) {
  return new Request("https://manager-api.example.test/api/applications/" + appId + "/status", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
}

test("status update calls the atomic RPC using the verified actor", async () => {
  const { handler, calls } = setup();
  const response = await handler.fetch(post(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).pathname, "/rest/v1/rpc/manager_staff_application_set_status");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    p_actor_id: actorId, p_application_id: appId, p_status: "under_review"
  });
});

test("status update denies auditor and any role without update capability", async () => {
  const { handler, calls } = setup({ role: "auditor", allowed: false });
  const response = await handler.fetch(post(), env);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test("status update rejects unknown status, extra fields and non-JSON bodies", async () => {
  const { handler, calls } = setup();
  for (const request of [
    post({ status: "hired" }),
    post({ status: "submitted", actor_id: actorId }),
    post({ status: "submitted" }, { "content-type": "text/plain" })
  ]) {
    const response = await handler.fetch(request, env);
    assert.ok([400, 415, 422].includes(response.status));
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal(calls.length, 0);
});

test("status update fails closed when the transactional RPC is missing or rejects the actor", async () => {
  const missing = setup({ upstream: new Response(JSON.stringify({ code: "PGRST202" }), {
    status: 404, headers: { "content-type": "application/json" }
  }) });
  const missingResponse = await missing.handler.fetch(post(), env);
  assert.equal(missingResponse.status, 503);
  assert.deepEqual(await missingResponse.json(), { error: "status_service_not_ready" });

  const denied = setup({ upstream: new Response(JSON.stringify({ code: "42501" }), {
    status: 403, headers: { "content-type": "application/json" }
  }) });
  const deniedResponse = await denied.handler.fetch(post(), env);
  assert.equal(deniedResponse.status, 403);
});

test("status update maps missing application and rejects invalid verified subject", async () => {
  const missing = setup({ upstream: new Response(JSON.stringify({ code: "P0002" }), {
    status: 404, headers: { "content-type": "application/json" }
  }) });
  const missingResponse = await missing.handler.fetch(post(), env);
  assert.equal(missingResponse.status, 404);

  const invalid = setup({ actor: "not-a-uuid" });
  const invalidResponse = await invalid.handler.fetch(post(), env);
  assert.equal(invalidResponse.status, 403);
  assert.equal(invalid.calls.length, 0);
});

test("status route allows only its matching POST preflight", async () => {
  const { handler } = setup();
  const response = await handler.fetch(new Request(
    "https://manager-api.example.test/api/applications/" + appId + "/status",
    { method: "OPTIONS", headers: {
      origin: "https://jobs-grid.co.ke",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, content-type"
    }}
  ), { ...env, MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" });
  assert.equal(response.status, 204);
});
