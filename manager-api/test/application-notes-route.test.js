import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/index.js";

const appId = "9f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const actorId = "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key"
};

function setup({ authResult = { allowed: true, principal: { sub: actorId }, roles: ["reviewer"] }, upstream = new Response(null, { status: 204 }) } = {}) {
  const calls = [];
  const handler = createWorker({
    createAuth: () => ({ authorize: async (_request, capability) => {
      assert.equal(capability, "applications:notes:write");
      return authResult;
    }}),
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return upstream;
    }
  });
  return { handler, calls };
}

function post(body = { note: "Reviewed supporting experience." }, headers = {}) {
  return new Request("https://manager-api.example.test/api/applications/" + appId + "/notes", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
}

test("internal note uses the transactional RPC with verified actor and application IDs", async () => {
  const { handler, calls } = setup();
  const response = await handler.fetch(post(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(calls.length, 1);
  const call = calls[0];
  assert.equal(new URL(call.url).pathname, "/rest/v1/rpc/manager_staff_application_add_note");
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers.apikey, env.SUPABASE_SECRET_KEY);
  assert.deepEqual(JSON.parse(call.options.body), {
    p_actor_id: actorId, p_application_id: appId, p_note: "Reviewed supporting experience."
  });
});

test("internal notes deny publisher and auditor roles before database access", async () => {
  for (const role of ["publisher", "auditor"]) {
    const { handler, calls } = setup({
      authResult: { allowed: false, principal: { sub: actorId }, roles: [role] }
    });
    const response = await handler.fetch(post(), env);
    assert.equal(response.status, 403);
    assert.equal(calls.length, 0);
  }
});

test("internal notes reject invalid payloads, content type and oversized body", async () => {
  const { handler, calls } = setup();
  for (const request of [
    post({ note: "   " }),
    post({ note: "valid", actor_id: actorId }),
    post({ note: "x".repeat(5001) }),
    post({ note: "valid" }, { "content-type": "text/plain" })
  ]) {
    const response = await handler.fetch(request, env);
    assert.ok([415, 422, 400].includes(response.status));
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  const oversized = await handler.fetch(new Request(
    "https://manager-api.example.test/api/applications/" + appId + "/notes",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "x".repeat(13000) }) }
  ), env);
  assert.equal(oversized.status, 413);
  assert.equal(calls.length, 0);
});

test("internal notes do not report success when transactional RPC is unavailable", async () => {
  const { handler } = setup({
    upstream: new Response(JSON.stringify({ code: "PGRST202" }), {
      status: 404, headers: { "content-type": "application/json" }
    })
  });
  const response = await handler.fetch(post(), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "notes_service_not_ready" });
});

test("internal notes require a valid verified staff UUID and fail closed on RPC errors", async () => {
  const invalidActor = setup({
    authResult: { allowed: true, principal: { sub: "not-a-uuid" }, roles: ["reviewer"] }
  });
  const denied = await invalidActor.handler.fetch(post(), env);
  assert.equal(denied.status, 403);
  assert.equal(invalidActor.calls.length, 0);

  const failed = setup({
    upstream: new Response(JSON.stringify({ code: "P0002" }), {
      status: 404, headers: { "content-type": "application/json" }
    })
  });
  const missing = await failed.handler.fetch(post(), env);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "application_not_found" });
});

test("internal notes allow only the matching POST preflight", async () => {
  const { handler } = setup();
  const allowed = await handler.fetch(new Request(
    "https://manager-api.example.test/api/applications/" + appId + "/notes",
    { method: "OPTIONS", headers: {
      origin: "https://jobs-grid.co.ke",
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, content-type"
    }}
  ), { ...env, MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" });
  assert.equal(allowed.status, 204);
  assert.match(allowed.headers.get("access-control-allow-methods"), /POST/);
});
