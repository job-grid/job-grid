import test from "node:test";
import assert from "node:assert/strict";
import { createManagerAuthFromEnv } from "../src/manager-auth-env.js";

const env = {
  SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key"
};

test("requires both trusted Worker environment values", () => {
  assert.throws(() => createManagerAuthFromEnv({}), /manager_auth_environment_missing/);
  assert.throws(() => createManagerAuthFromEnv({ SUPABASE_URL: env.SUPABASE_URL }), /manager_auth_environment_missing/);
  assert.throws(() => createManagerAuthFromEnv({ ...env, SUPABASE_URL: "http://example.com" }), /invalid_supabase_url/);
});

test("constructs without network access and defers lookups until authorization", () => {
  let calls = 0;
  const auth = createManagerAuthFromEnv(env, {
    fetchImpl: async () => { calls++; throw new Error("network_should_not_run_during_construction"); }
  });
  assert.equal(typeof auth.authorize, "function");
  assert.equal(calls, 0);
});

test("missing or malformed authorization is denied without network access", async () => {
  let calls = 0;
  const auth = createManagerAuthFromEnv(env, {
    fetchImpl: async () => { calls++; throw new Error("network_should_not_run"); }
  });
  const result = await auth.authorize(new Request("https://manager.example/api/staff/check"), "applications:read");
  assert.equal(result.allowed, false);
  assert.equal(result.principal, null);
  assert.equal(calls, 0);
});
