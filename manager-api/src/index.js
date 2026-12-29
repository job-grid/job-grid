import { createManagerAuthFromEnv } from "./manager-auth-env.js";
import { ROLE_CAPABILITIES } from "./auth.js";

const NO_STORE = { "Cache-Control": "no-store" };
const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET",
  "Access-Control-Allow-Headers": "Authorization",
  "Access-Control-Max-Age": "600",
  "Vary": "Origin",
};

function allowedOrigins(env) {
  if (typeof env?.MANAGER_ALLOWED_ORIGINS !== "string") return new Set();
  const origins = new Set();
  for (const entry of env.MANAGER_ALLOWED_ORIGINS.split(",")) {
    const value = entry.trim();
    if (!value) continue;
    let parsed;
    try { parsed = new URL(value); } catch { throw new Error("invalid_manager_allowed_origin"); }
    if (parsed.protocol !== "https:" || parsed.origin !== value || parsed.username ||
        parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      throw new Error("invalid_manager_allowed_origin");
    }
    origins.add(parsed.origin);
  }
  return origins;
}

function corsForRequest(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return { headers: {}, denied: false, preflight: false };
  let allowlist;
  try { allowlist = allowedOrigins(env); } catch {
    return { headers: {}, denied: true, preflight: request.method === "OPTIONS" };
  }
  if (!allowlist.has(origin)) {
    return { headers: {}, denied: true, preflight: request.method === "OPTIONS" };
  }
  return {
    headers: { ...CORS_HEADERS, "Access-Control-Allow-Origin": origin },
    denied: false,
    preflight: request.method === "OPTIONS",
  };
}

export function createWorker({ createAuth = createManagerAuthFromEnv } = {}) {
  // Reuse auth dependencies for the lifetime of this Worker isolate and env
  // binding object. A new env object (including after a binding rotation) gets
  // a fresh resolver and role-store configuration.
  const authByEnv = new WeakMap();

  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const isApi = url.pathname.startsWith("/api/");
      const cors = isApi ? corsForRequest(request, env) : {
        headers: {}, denied: false, preflight: false
      };

      if (isApi && cors.denied) {
        return Response.json({ error: "origin_not_allowed" }, {
          status: 403, headers: { ...NO_STORE, Vary: "Origin" }
        });
      }

      if (isApi && cors.preflight) {
        if (url.pathname !== "/api/staff/session" ||
            request.headers.get("access-control-request-method") !== "GET") {
          return new Response(null, { status: 403, headers: { ...NO_STORE, Vary: "Origin" } });
        }
        const requestedHeaders = (request.headers.get("access-control-request-headers") || "")
          .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
        if (requestedHeaders.some(value => value !== "authorization")) {
          return new Response(null, { status: 403, headers: { ...NO_STORE, Vary: "Origin" } });
        }
        return new Response(null, { status: 204, headers: { ...NO_STORE, ...cors.headers } });
      }

      if (url.pathname === "/api/health") {
        if (request.method !== "GET") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "GET" }
          });
        }
        return Response.json(
          { status: "ok", service: "job-grid-manager-api", mode: "bootstrap" },
          { headers: { ...NO_STORE, ...cors.headers } },
        );
      }

      // Read-only identity check. No application, CV, or profile data is returned.
      if (url.pathname === "/api/staff/session") {
        if (request.method !== "GET") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, ...cors.headers, Allow: "GET" }
          });
        }

        let auth;
        try {
          auth = authByEnv.get(env);
          if (!auth) {
            auth = createAuth(env);
            authByEnv.set(env, auth);
          }
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }

        let result;
        try {
          result = await auth.authorize(request, "applications:read");
        } catch {
          // Fail closed without returning upstream auth, JWKS, or database details.
          return Response.json({ error: "manager_auth_unavailable" }, {
            status: 503, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (!result || !result.principal || typeof result.principal.sub !== "string" || !result.principal.sub.trim()) {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        if (result.allowed !== true || !Array.isArray(result.roles) ||
            result.roles.length === 0 ||
            result.roles.some(role => typeof role !== "string" || !Object.hasOwn(ROLE_CAPABILITIES, role))) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: { ...NO_STORE, ...cors.headers }
          });
        }
        return Response.json({
          authenticated: true,
          staff: true,
          roles: result.roles
        }, { headers: { ...NO_STORE, ...cors.headers } });
      }

      if (isApi) {
        return Response.json(
          { error: "manager_api_not_configured" },
          { status: 503, headers: { ...NO_STORE, ...cors.headers } },
        );
      }

      return Response.json({ error: "not_found" }, {
        status: 404, headers: NO_STORE
      });
    },
  };
}

export default createWorker();
