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
      return new Response(JSON.stringify([{ role: "reviewer" }]), { status: 200 });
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
      return new Response("[]", { status: 200 });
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
    fetchImpl: async () => new Response(JSON.stringify({ role: "reviewer" }), { status: 200 })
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


test("rejects oversized and excessive role responses", async () => {
  const oversized = createSupabaseRoleStore({
    ...config,
    fetchImpl: async () => new Response("x".repeat(16 * 1024 + 1), { status: 200 })
  });
  await assert.rejects(oversized.findRolesForUser("verified-user"), /supabase_role_response_too_large/);

  const excessive = createSupabaseRoleStore({
    ...config,
    fetchImpl: async () => new Response(JSON.stringify(Array.from({ length: 33 }, () => ({ role: "reviewer" }))), { status: 200 })
  });
  await assert.rejects(excessive.findRolesForUser("verified-user"), /invalid_supabase_role_response/);
});


test("aborts a stalled Supabase role lookup", async () => {
  let receivedSignal;
  const store = createSupabaseRoleStore({
    ...config,
    fetchImpl: async (_url, options) => {
      receivedSignal = options.signal;
      return await new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        }, { once: true });
      });
    }
  });
  await assert.rejects(store.findRolesForUser("verified-user"), error => error.name === "AbortError");
  assert.equal(receivedSignal.aborted, true);
});

test("cancels a role response stream as soon as the byte limit is exceeded", async () => {
  let cancelled = false;
  const store = createSupabaseRoleStore({
    ...config,
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(16 * 1024)));
        controller.enqueue(new TextEncoder().encode("overflow"));
      },
      cancel() { cancelled = true; }
    }), { status: 200 })
  });
  await assert.rejects(store.findRolesForUser("verified-user"), /supabase_role_response_too_large/);
  assert.equal(cancelled, true);
});
