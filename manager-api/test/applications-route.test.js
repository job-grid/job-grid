import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/index.js";

const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key"
};
const rows = [
  {
    id: "9f8f4c3d-2a1b-4c5d-8e6f-1234567890ab",
    job_id: "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab",
    full_name: "Synthetic Candidate", email: "candidate@example.test",
    phone: "000000000", country_code: "KE", city: "Nairobi",
    preferred_destinations: ["Kenya"], experience_summary: "Synthetic experience",
    skills: ["Testing"], cv_storage_path: "private-applications/secret.pdf",
    status: "submitted", submitted_at: "2026-12-29T10:20:30.000Z",
    updated_at: "2026-12-29T10:20:30.000Z"
  }
];

function makeHandler({ authResult = { allowed: true, principal: { sub: "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab" }, roles: ["reviewer"] }, data = {
  applications: rows.map(({ cv_storage_path, ...row }) => ({ ...row, has_cv: Boolean(cv_storage_path) })),
  has_more: false
}, upstreamStatus = 200 } = {}) {
  const calls = [];
  const handler = createWorker({
    createAuth: () => ({ authorize: async (_request, capability) => {
      assert.equal(capability, "applications:read");
      return authResult;
    }}),
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      return new Response(JSON.stringify(data), { status: upstreamStatus, headers: { "content-type": "application/json" } });
    }
  });
  return { handler, calls };
}

test("applications endpoint returns allowlisted rows and never exposes CV storage paths", async () => {
  const { handler, calls } = makeHandler();
  const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications"), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.applications.length, 1);
  assert.equal(body.applications[0].has_cv, true);
  assert.equal("cv_storage_path" in body.applications[0], false);
  assert.equal(JSON.stringify(body).includes("private-applications"), false);
  assert.equal(body.next_cursor, null);
  const query = new URL(calls[0].url);
  assert.equal(query.pathname, "/rest/v1/rpc/manager_staff_application_list_page");
  const args = JSON.parse(calls[0].options.body);
  assert.equal(args.p_limit, 25);
  assert.equal(args.p_actor_id, "8f8f4c3d-2a1b-4c5d-8e6f-1234567890ab");
  assert.equal(args.p_cursor_id, null);
  assert.equal(calls[0].options.headers.apikey, env.SUPABASE_SECRET_KEY);
});

test("applications endpoint applies stable keyset cursor and bounded page size", async () => {
  const { handler, calls } = makeHandler({ data: {
    applications: [{ id: "7f8f4c3d-2a1b-4c5d-8e6f-1234567890ab",
      submitted_at: rows[0].submitted_at, has_cv: false }],
    has_more: true
  } });
  const cursor = Buffer.from(JSON.stringify({
    v: 1, submitted_at: rows[0].submitted_at, id: rows[0].id
  })).toString("base64url");
  const response = await handler.fetch(new Request(
    "https://manager-api.example.test/api/applications?limit=1&cursor=" + cursor
  ), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.applications.length, 1);
  assert.equal(typeof body.next_cursor, "string");
  const args = JSON.parse(calls[0].options.body);
  assert.equal(args.p_limit, 1);
  assert.equal(args.p_cursor_submitted_at, rows[0].submitted_at);
  assert.equal(args.p_cursor_id, rows[0].id);
});

test("applications endpoint denies missing or insufficient staff authorization before data access", async () => {
  for (const authResult of [
    { allowed: false, principal: { sub: "synthetic-user" }, roles: ["auditor"] },
    { allowed: false, principal: null, roles: [] }
  ]) {
    const { handler, calls } = makeHandler({ authResult });
    const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications"), env);
    assert.equal(response.status, authResult.principal ? 403 : 401);
    assert.equal(calls.length, 0);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("applications endpoint rejects malformed cursors and non-GET methods", async () => {
  const { handler, calls } = makeHandler();
  const invalid = await handler.fetch(new Request("https://manager-api.example.test/api/applications?cursor=bad!"), env);
  assert.equal(invalid.status, 400);
  const method = await handler.fetch(new Request("https://manager-api.example.test/api/applications", { method: "POST" }), env);
  assert.equal(method.status, 405);
  assert.equal(calls.length, 0);
});

test("applications endpoint fails closed on upstream errors and malformed rows", async () => {
  for (const options of [
    { upstreamStatus: 500 },
    { data: { applications: [{ id: rows[0].id, submitted_at: rows[0].submitted_at,
      has_cv: true, cv_storage_path: "must-not-return" }], has_more: false } }
  ]) {
    const { handler } = makeHandler(options);
    const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications"), env);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});


test("application list builds the next cursor without losing PostgreSQL microseconds", async () => {
  const timestamp = "2026-12-29T10:20:30.123456+00:00";
  const id = "7f8f4c3d-2a1b-4c5d-8e6f-1234567890ab";
  const { handler } = makeHandler({ data: {
    applications: [{ id, submitted_at: timestamp, has_cv: false }],
    has_more: true
  } });
  const response = await handler.fetch(new Request("https://manager-api.example.test/api/applications?limit=1"), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  const parsed = new URLSearchParams({ cursor: body.next_cursor });
  const decoded = JSON.parse(Buffer.from(body.next_cursor, "base64url").toString("utf8"));
  assert.equal(decoded.submitted_at, timestamp);
  assert.equal(decoded.id, id);
  assert.equal(parsed.has("cursor"), true);
});
