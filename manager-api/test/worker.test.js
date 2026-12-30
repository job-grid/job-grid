import test from "node:test";
import assert from "node:assert/strict";
import worker, { createWorker } from "../src/index.js";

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

test("staff session route returns only verified staff roles", async () => {
  const handler = createWorker({
    createAuth: () => ({
      authorize: async (_request, capability) => {
        assert.equal(capability, "applications:read");
        return { allowed: true, principal: { sub: "fictional-user" }, roles: ["reviewer"] };
      }
    })
  });
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session"),
    env,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    authenticated: true, staff: true, roles: ["reviewer"],
  });
});


test("reuses auth dependencies for repeated requests in the same Worker environment", async () => {
  let factoryCalls = 0;
  let authorizeCalls = 0;
  const handler = createWorker({
    createAuth: () => {
      factoryCalls++;
      return {
        authorize: async () => {
          authorizeCalls++;
          return { allowed: true, principal: { sub: "fictional-user" }, roles: ["reviewer"] };
        }
      };
    }
  });
  for (let i = 0; i < 2; i++) {
    const response = await handler.fetch(
      new Request("https://manager-api.example.test/api/staff/session"), env,
    );
    assert.equal(response.status, 200);
  }
  assert.equal(factoryCalls, 1);
  assert.equal(authorizeCalls, 2);
});


test("rebuilds auth dependencies when Worker environment bindings change", async () => {
  let factoryCalls = 0;
  const handler = createWorker({
    createAuth: () => {
      factoryCalls++;
      return {
        authorize: async () => ({
          allowed: true, principal: { sub: "fictional-user" }, roles: ["reviewer"]
        })
      };
    }
  });
  for (const requestEnv of [{}, {}]) {
    const response = await handler.fetch(
      new Request("https://manager-api.example.test/api/staff/session"), requestEnv,
    );
    assert.equal(response.status, 200);
  }
  assert.equal(factoryCalls, 2);
});

test("staff session denies valid identities without the route capability", async () => {
  const handler = createWorker({
    createAuth: () => ({
      authorize: async () => ({
        allowed: false, principal: { sub: "fictional-user" }, roles: ["auditor"]
      })
    })
  });
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session"),
    env,
  );
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "staff_access_denied" });
});


test("staff session fails closed when the auth dependency throws", async () => {
  const handler = createWorker({
    createAuth: () => ({
      authorize: async () => { throw new Error("synthetic_upstream_secret_detail"); }
    })
  });
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session", {
      headers: { origin: "https://jobs-grid.co.ke" }
    }),
    { MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" },
  );
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), "https://jobs-grid.co.ke");
  const body = await response.text();
  assert.deepEqual(JSON.parse(body), { error: "manager_auth_unavailable" });
  assert.doesNotMatch(body, /synthetic_upstream_secret_detail/);
});

test("staff session route is read-only", async () => {
  const response = await worker.fetch(
    new Request("https://manager-api.example.test/api/staff/session", { method: "POST" }), env,
  );
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET");
});


test("CORS allows only an explicitly configured Manager origin", async () => {
  const handler = createWorker({
    createAuth: () => ({
      authorize: async () => ({
        allowed: true, principal: { sub: "fictional-user" }, roles: ["reviewer"]
      })
    })
  });
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session", {
      headers: { origin: "https://jobs-grid.co.ke" }
    }),
    { MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://jobs-grid.co.ke");
  assert.equal(response.headers.get("vary"), "Origin");
  assert.equal(response.headers.get("access-control-allow-credentials"), null);
});

test("CORS rejects an unlisted origin before authorization", async () => {
  let authCalls = 0;
  const handler = createWorker({
    createAuth: () => ({
      authorize: async () => {
        authCalls++;
        return { allowed: true, principal: { sub: "fictional-user" }, roles: ["reviewer"] };
      }
    })
  });
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session", {
      headers: { origin: "https://attacker.example" }
    }),
    { MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" },
  );
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "origin_not_allowed" });
  assert.equal(authCalls, 0);
});

test("CORS preflight permits only GET with Authorization", async () => {
  const handler = createWorker();
  const allowed = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session", {
      method: "OPTIONS",
      headers: {
        origin: "https://jobs-grid.co.ke",
        "access-control-request-method": "GET",
        "access-control-request-headers": "authorization",
      }
    }),
    { MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" },
  );
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-methods"), "GET");
  assert.equal(allowed.headers.get("access-control-allow-headers"), "Authorization, Content-Type");

  const denied = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session", {
      method: "OPTIONS",
      headers: {
        origin: "https://jobs-grid.co.ke",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization",
      }
    }),
    { MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" },
  );
  assert.equal(denied.status, 403);
});

test("CORS preflight advertises POST only for application write routes", async () => {
  const handler = createWorker();
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/applications/123e4567-e89b-12d3-a456-426614174000/notes", {
      method: "OPTIONS",
      headers: {
        origin: "https://jobs-grid.co.ke",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization, content-type",
      }
    }),
    { MANAGER_ALLOWED_ORIGINS: "https://jobs-grid.co.ke" },
  );
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-methods"), "POST");
  assert.equal(response.headers.get("access-control-allow-headers"), "Authorization, Content-Type");
});

test("CORS configuration rejects wildcard and non-HTTPS origins", async () => {
  const handler = createWorker();
  for (const configured of ["*", "http://jobs-grid.co.ke", "https://jobs-grid.co.ke/path"]) {
    const response = await handler.fetch(
      new Request("https://manager-api.example.test/api/staff/session", {
        headers: { origin: "https://jobs-grid.co.ke" }
      }),
      { MANAGER_ALLOWED_ORIGINS: configured },
    );
    assert.equal(response.status, 403);
  }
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


test("real route composition verifies a synthetic JWT and trusted role lookup", async () => {
  const { webcrypto } = await import("node:crypto");
  const { createManagerAuthFromEnv } = await import("../src/manager-auth-env.js");
  const pair = await webcrypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
  }, true, ["sign", "verify"]);
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "synthetic-manager-test-key";
  jwk.use = "sig";
  jwk.alg = "RS256";

  const issuer = "https://tnrdovdhlwitjzecduxa.supabase.co/auth/v1";
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "RS256", typ: "JWT", kid: jwk.kid });
  const claims = encode({
    iss: issuer, aud: "authenticated", sub: "fictional-staff-user",
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300,
  });
  const signingInput = `${header}.${claims}`;
  const signature = await webcrypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(signingInput),
  );
  const token = `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
  const calls = [];

  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/auth/v1/.well-known/jwks.json")) {
      return new Response(JSON.stringify({ keys: [jwk] }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    }
    if (String(url).includes("/rest/v1/staff_roles")) {
      assert.equal(options.method, "GET");
      assert.equal(options.headers.apikey, "sb_secret_synthetic_test_key");
      assert.match(String(url), /user_id=eq\.fictional-staff-user/);
      return new Response(JSON.stringify([{ role: "reviewer" }]), {
        status: 200, headers: { "content-type": "application/json" },
      });
    }
    throw new Error("unexpected_synthetic_fetch_target");
  };

  const handler = createWorker({
    createAuth: workerEnv => createManagerAuthFromEnv(workerEnv, { fetchImpl }),
  });
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session", {
      headers: { authorization: `Bearer ${token}` },
    }),
    {
      SUPABASE_URL: "https://tnrdovdhlwitjzecduxa.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_key",
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    authenticated: true, staff: true, roles: ["reviewer"],
  });
  assert.equal(calls.length, 2);
});

test("health endpoint rejects non-GET methods", async () => {
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
    const response = await worker.fetch(
      new Request("https://manager-api.example.test/api/health", { method }), env,
    );
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET");
    assert.deepEqual(await response.json(), { error: "method_not_allowed" });
  }
});

test("staff session rejects truthy non-boolean authorization and malformed role lists", async () => {
  for (const result of [
    { allowed: "true", principal: { sub: "fictional-user" }, roles: ["reviewer"] },
    { allowed: true, principal: { sub: "fictional-user" }, roles: [] },
    { allowed: true, principal: { sub: "fictional-user" }, roles: ["admin"] },
    { allowed: true, principal: { sub: "fictional-user" }, roles: ["reviewer", null] }
  ]) {
    const handler = createWorker({ createAuth: () => ({ authorize: async () => result }) });
    const response = await handler.fetch(
      new Request("https://manager-api.example.test/api/staff/session"), env,
    );
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "staff_access_denied" });
  }
});

test("staff session rejects a principal without a verified subject", async () => {
  const handler = createWorker({
    createAuth: () => ({ authorize: async () => ({ allowed: true, principal: {}, roles: ["reviewer"] }) })
  });
  const response = await handler.fetch(
    new Request("https://manager-api.example.test/api/staff/session"), env,
  );
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});


test("API abuse guard returns 429 with Retry-After after the per-isolate threshold", async () => {
  const handler = createWorker();
  let limited;
  for (let i = 0; i < 121; i++) {
    limited = await handler.fetch(
      new Request("https://manager-api.example.test/api/unknown", {
        headers: { "cf-connecting-ip": "203.0.113.10" }
      }),
      env,
    );
  }
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after") !== null, true);
  assert.equal(limited.headers.get("cache-control"), "no-store");
  assert.deepEqual(await limited.json(), { error: "rate_limit_exceeded" });
});

test("API abuse guard isolates client IPs and does not rate-limit non-API paths", async () => {
  const handler = createWorker();
  let firstClientResponse;
  for (let i = 0; i < 120; i++) {
    firstClientResponse = await handler.fetch(
      new Request("https://manager-api.example.test/api/unknown", {
        headers: { "cf-connecting-ip": "203.0.113.11" }
      }),
      env,
    );
  }
  assert.equal(firstClientResponse.status, 503);
  const otherClient = await handler.fetch(
    new Request("https://manager-api.example.test/api/unknown", {
      headers: { "cf-connecting-ip": "203.0.113.12" }
    }),
    env,
  );
  assert.equal(otherClient.status, 503);
  const nonApi = await handler.fetch(new Request("https://manager-api.example.test/health"), env);
  assert.equal(nonApi.status, 404);
});
