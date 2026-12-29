import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/index.js";

const appId = "9f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const actorId = "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key"
};
const row = { id: appId, cv_storage_path: "private-applications/synthetic-cv.pdf" };

function setup({ role = "reviewer", allowed = true, rows = [row], auditStatus = 201 } = {}) {
  const calls = [];
  const handler = createWorker({
    createAuth: () => ({ authorize: async (_request, capability) => {
      assert.equal(capability, "applications:cv:read");
      return { allowed, principal: { sub: actorId }, roles: [role] };
    }}),
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      if (calls.length === 1) return new Response(JSON.stringify(rows), {
        status: 200, headers: { "content-type": "application/json" }
      });
      if (calls.length === 2) return new Response(JSON.stringify({
        signedURL: "/storage/v1/object/sign/candidate-cvs/private-applications/synthetic-cv.pdf?token=synthetic"
      }), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(null, { status: auditStatus });
    }
  });
  return { handler, calls };
}

function request(method = "POST") {
  return new Request("https://manager-api.example.test/api/applications/" + appId + "/cv-link", { method });
}

test("CV link is short-lived and returned only after access audit succeeds", async () => {
  const { handler, calls } = setup();
  const response = await handler.fetch(request(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.expires_in_seconds, 60);
  assert.match(body.url, /^https:\/\/tnrdovdhlwitjzecduxa\.supabase\.co\/storage\/v1\/object\/sign\/candidate-cvs\//);
  assert.equal(calls.length, 3);
  assert.equal(new URL(calls[0].url).searchParams.get("select"), "id,cv_storage_path");
  assert.equal(new URL(calls[1].url).pathname, "/storage/v1/object/sign/candidate-cvs/private-applications/synthetic-cv.pdf");
  assert.deepEqual(JSON.parse(calls[1].options.body), { expiresIn: 60 });
  assert.equal(new URL(calls[2].url).pathname, "/rest/v1/audit_logs");
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    actor_id: actorId, action: "candidate_cv_accessed",
    entity_type: "candidate_application", entity_id: appId,
    details: { expires_in_seconds: 60 }
  });
});

test("CV access denies publisher and auditor before database access", async () => {
  for (const role of ["publisher", "auditor"]) {
    const { handler, calls } = setup({ role, allowed: false });
    const response = await handler.fetch(request(), env);
    assert.equal(response.status, 403);
    assert.equal(calls.length, 0);
  }
});

test("CV link is never returned if audit insertion fails", async () => {
  const { handler } = setup({ auditStatus: 500 });
  const response = await handler.fetch(request(), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "cv_access_audit_failed" });
});

test("CV route does not sign missing files or unsafe stored paths", async () => {
  for (const rows of [[], [{ id: appId, cv_storage_path: "../outside.pdf" }]]) {
    const { handler, calls } = setup({ rows });
    const response = await handler.fetch(request(), env);
    assert.ok([404, 503].includes(response.status));
    assert.equal(calls.length, 1);
  }
});

test("CV route enforces POST and returns no-store errors", async () => {
  const { handler, calls } = setup();
  const response = await handler.fetch(request("GET"), env);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(calls.length, 0);
});
