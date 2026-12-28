import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const env = {};

test("health endpoint returns minimal bootstrap status", async () => {
  const response = await worker.fetch(new Request("https://manager-api.example.test/api/health"), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    status: "ok", service: "job-grid-manager-api", mode: "bootstrap",
  });
});

test("staff session route is unavailable without trusted Worker configuration", async () => {
  const response = await worker.fetch(
    new Request("https://manager-api.example.test/api/staff/session", {
      headers: { authorization: "Bearer synthetic.invalid.token" },
    }), env,
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "manager_auth_not_configured" });
});

test("staff session route is read-only", async () => {
  const response = await worker.fetch(
    new Request("https://manager-api.example.test/api/staff/session", { method: "POST" }), env,
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});

test("other Manager API routes remain disabled", async () => {
  const response = await worker.fetch(new Request("https://manager-api.example.test/api/records"), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "manager_api_not_configured" });
});

test("unknown paths do not expose implementation details", async () => {
  const response = await worker.fetch(new Request("https://manager-api.example.test/internal"), env);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});
