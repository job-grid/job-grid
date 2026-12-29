import test from "node:test";
import assert from "node:assert/strict";
import { createJwksResolver } from "../src/jwks.js";

const rsa = { kid: "rsa-1", kty: "RSA", use: "sig", alg: "RS256", n: "AQ", e: "AQAB" };
const ec = { kid: "ec-1", kty: "EC", crv: "P-256", x: "AQ", y: "AQ", use: "sig", alg: "ES256" };
function response(payload, options = {}) {
  const headers = { "content-type": "application/json" };
  if (options.length !== undefined) headers["content-length"] = String(options.length);
  const result = new Response(options.body ?? JSON.stringify(payload), {
    status: options.ok === false ? 503 : 200, headers
  });
  if (options.redirected) Object.defineProperty(result, "redirected", { value: true });
  return result;
}
test("loads supported keys from configured HTTPS issuer and caches them", async () => {
  let calls = 0;
  const resolver = createJwksResolver({ issuer: "https://example.test/auth/v1", fetchImpl: async (url, init) => {
    calls++; assert.equal(url, "https://example.test/auth/v1/.well-known/jwks.json");
    assert.equal(init.redirect, "error"); return response({ keys: [rsa, ec] });
  }});
  assert.equal((await resolver.resolve("rsa-1", "RS256")).kid, "rsa-1");
  assert.equal((await resolver.resolve("ec-1", "ES256")).kid, "ec-1");
  assert.equal(calls, 1);
});
test("refreshes once when a key id is not in the cached set", async () => {
  let calls = 0;
  const resolver = createJwksResolver({ issuer: "https://example.test", fetchImpl: async () => {
    calls++; return response({ keys: calls === 1 ? [rsa] : [rsa, ec] });
  }});
  assert.equal((await resolver.resolve("ec-1", "ES256")).kid, "ec-1");
  assert.equal(calls, 2);
});
test("rejects non-HTTPS or credential-bearing issuer URLs", () => {
  for (const issuer of ["http://example.test", "https://user:pass@example.test", "https://example.test/?x=1"]) {
    assert.throws(() => createJwksResolver({ issuer }), /invalid_auth_issuer/);
  }
});
test("rejects redirects, failed responses, oversized and malformed documents", async () => {
  for (const fetchImpl of [
    async () => response({ keys: [rsa] }, { redirected: true }),
    async () => response({ keys: [rsa] }, { ok: false }),
    async () => response({ keys: [rsa] }, { length: 70000 }),
    async () => response(null, { body: "not-json" }),
    async () => response({ keys: [] })
  ]) {
    const resolver = createJwksResolver({ issuer: "https://example.test", fetchImpl });
    await assert.rejects(resolver.getJwks());
  }
});
test("does not accept duplicate ids or unsupported signing keys", async () => {
  const duplicate = createJwksResolver({ issuer: "https://example.test", fetchImpl: async () => response({ keys: [rsa, rsa] }) });
  await assert.rejects(duplicate.getJwks(), /duplicate_jwks_key_id/);
  const unsupported = createJwksResolver({ issuer: "https://example.test", fetchImpl: async () => response({ keys: [{ kid: "bad", kty: "oct", k: "secret" }] }) });
  await assert.rejects(unsupported.getJwks(), /no_supported_signing_keys/);
});
test("unknown keys fail closed after a refresh", async () => {
  const resolver = createJwksResolver({ issuer: "https://example.test", fetchImpl: async () => response({ keys: [rsa] }) });
  await assert.rejects(resolver.resolve("missing", "RS256"), /signing_key_not_found/);
});

test("cancels a JWKS stream as soon as the byte limit is exceeded", async () => {
  let cancelled = false;
  const resolver = createJwksResolver({
    issuer: "https://example.test",
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(64 * 1024)));
        controller.enqueue(new TextEncoder().encode("overflow"));
      },
      cancel() { cancelled = true; }
    }), { status: 200 })
  });
  await assert.rejects(resolver.getJwks(), /jwks_response_too_large/);
  assert.equal(cancelled, true);
});
