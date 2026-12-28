import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseRoleStore } from "../src/supabase-role-store.js";

const config = {
  supabaseUrl: "https://tnrdovdhlwitjzecduxa.supabase.co",
  secretKey: "sb_secret_synthetic_test_key"
};

test("queries only role for the authenticated user ID", async () => {
  let request;
  const store = createSupabaseRoleStore({
    ...config,
    fetchImpl: async (url, options) => {
      request = { url: new URL(url), options };
      return { ok: true, json: async () => [{ role: "reviewer" }] };
    }
  });

  const rows = await store.findRolesForUser("verified-user-123");
  assert.deepEqual(rows, [{ role: "reviewer" }]);
  assert.equal(request.url.pathname, "/rest/v1/staff_roles");
  assert.equal(request.url.searchParams.get("select"), "role");
  assert.equal(request.url.searchParams.get("user_id"), "eq.verified-user-123");
  assert.equal(request.options.method, "GET");
  assert.equal(request.options.redirect, "error");
  assert.equal(request.options.headers.apikey, config.secretKey);
  assert.equal("authorization" in request.options.headers, false);
  assert.equal("content-type" in request.options.headers, false);
});

test("encodes the authenticated user ID as a query parameter", async () => {
  let requestedUrl;
  const store = createSupabaseRoleStore({
    ...config,
    fetchImpl: async url => {
      requestedUrl = new URL(url);
      return { ok: true, json: async () => [] };
    }
  });
  await store.findRolesForUser("id&select=*");
  assert.equal(requestedUrl.searchParams.get("user_id"), "eq.id&select=*");
  assert.equal(requestedUrl.searchParams.get("select"), "role");
});

test("rejects invalid config and user IDs before network access", async () => {
  const fetchImpl = async () => { throw new Error("network_must_not_run"); };
  for (const options of [
    { ...config, supabaseUrl: "http://tnrdovdhlwitjzecduxa.supabase.co", fetchImpl },
    { ...config, supabaseUrl: "https://example.com", fetchImpl },
    { ...config, secretKey: "service_role_jwt", fetchImpl },
    { ...config, secretKey: "", fetchImpl }
  ]) assert.throws(() => createSupabaseRoleStore(options));

  const store = createSupabaseRoleStore({ ...config, fetchImpl });
  for (const userId of ["", "  ", 123, "x".repeat(257)]) {
    await assert.rejects(store.findRolesForUser(userId), /invalid_authenticated_user_id/);
  }
});

test("HTTP errors and malformed response bodies reject", async () => {
  const failed = createSupabaseRoleStore({
    ...config,
    fetchImpl: async () => ({ ok: false, status: 403 })
  });
  await assert.rejects(failed.findRolesForUser("verified-user"), /supabase_role_lookup_failed/);

  const malformed = createSupabaseRoleStore({
    ...config,
    fetchImpl: async () => ({ ok: true, json: async () => ({ role: "reviewer" }) })
  });
  await assert.rejects(malformed.findRolesForUser("verified-user"), /invalid_supabase_role_response/);
});

test("network errors propagate for the caller to deny access", async () => {
  const store = createSupabaseRoleStore({
    ...config,
    fetchImpl: async () => { throw new Error("network_down"); }
  });
  await assert.rejects(store.findRolesForUser("verified-user"), /network_down/);
});
