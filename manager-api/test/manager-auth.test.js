import test from "node:test";
import assert from "node:assert/strict";
import { authorizeManagerRequest } from "../src/manager-auth.js";

const enc = new TextEncoder();
const b64 = value => Buffer.from(value).toString("base64url");
const part = value => b64(enc.encode(JSON.stringify(value)));

async function fixture(claimOverrides = {}) {
  const pair = await crypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256"
  }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  Object.assign(jwk, { kid: "manager-auth-test", use: "sig", alg: "RS256" });
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "https://synthetic.example/auth/v1",
    aud: "authenticated",
    sub: "synthetic-staff-user",
    iat: now - 5,
    exp: now + 300,
    ...claimOverrides
  };
  const input = part({ alg: "RS256", typ: "JWT", kid: jwk.kid }) + "." + part(claims);
  const signature = await crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    pair.privateKey,
    enc.encode(input)
  );
  const token = input + "." + b64(signature);
  const options = {
    issuer: claims.iss,
    audience: "authenticated",
    jwksResolver: { resolve: async kid => kid === jwk.kid ? jwk : Promise.reject(new Error("unknown_key")) },
    roleStore: { findRolesForUser: async userId => userId === claims.sub ? [{ role: "reviewer" }] : [] },
    capability: "applications:read"
  };
  return { token, options, jwk };
}

test("valid signed token plus trusted database role authorizes the route capability", async () => {
  const f = await fixture();
  let lookedUp;
  f.options.roleStore.findRolesForUser = async userId => {
    lookedUp = userId;
    return [{ role: "reviewer" }];
  };
  const result = await authorizeManagerRequest(
    new Request("https://manager.example/api/applications", { headers: { authorization: `Bearer ${f.token}` } }),
    f.options
  );
  assert.equal(result.allowed, true);
  assert.deepEqual(result.roles, ["reviewer"]);
  assert.equal(result.principal.sub, "synthetic-staff-user");
  assert.equal(lookedUp, "synthetic-staff-user");
});

test("browser-supplied role metadata cannot grant a capability", async () => {
  const f = await fixture({ app_metadata: { role: "system_admin" }, user_metadata: { role: "system_admin" } });
  f.options.roleStore.findRolesForUser = async () => [{ role: "auditor" }];
  const result = await authorizeManagerRequest(
    new Request("https://manager.example/api/team", { headers: { authorization: `Bearer ${f.token}` } }),
    { ...f.options, capability: "team:manage" }
  );
  assert.equal(result.allowed, false);
  assert.deepEqual(result.roles, ["auditor"]);
});

test("missing, malformed and invalid tokens fail closed without role lookup", async () => {
  const f = await fixture();
  let lookups = 0;
  f.options.roleStore.findRolesForUser = async () => { lookups++; return [{ role: "system_admin" }]; };
  for (const authorization of [undefined, "Basic token", "Bearer two words", "Bearer a.b.c"]) {
    const headers = authorization ? { authorization } : {};
    const result = await authorizeManagerRequest(new Request("https://manager.example/api/team", { headers }), f.options);
    assert.equal(result.allowed, false);
    assert.equal(result.principal, null);
  }
  assert.equal(lookups, 0);
});

test("JWKS and role lookup failures deny access", async () => {
  const f = await fixture();
  const request = new Request("https://manager.example/api/applications", { headers: { authorization: `Bearer ${f.token}` } });
  const badJwks = await authorizeManagerRequest(request, { ...f.options, jwksResolver: { resolve: async () => { throw new Error("jwks_down"); } } });
  assert.equal(badJwks.allowed, false);
  const badRoles = await authorizeManagerRequest(request, { ...f.options, roleStore: { findRolesForUser: async () => { throw new Error("db_down"); } } });
  assert.equal(badRoles.allowed, false);
});

test("missing server configuration and unknown capability fail closed", async () => {
  const f = await fixture();
  const request = new Request("https://manager.example/api/applications", { headers: { authorization: `Bearer ${f.token}` } });
  assert.equal((await authorizeManagerRequest(request, {})).allowed, false);
  assert.equal((await authorizeManagerRequest(request, { ...f.options, capability: "" })).allowed, false);
});
