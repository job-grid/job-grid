import { createManagerAuthFromEnv } from "./manager-auth-env.js";

const NO_STORE = { "Cache-Control": "no-store" };

export function createWorker({ createAuth = createManagerAuthFromEnv } = {}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);

      if (request.method === "GET" && url.pathname === "/api/health") {
        return Response.json(
          { status: "ok", service: "job-grid-manager-api", mode: "bootstrap" },
          { headers: NO_STORE },
        );
      }

      // Read-only identity check. No application, CV, or profile data is returned.
      if (url.pathname === "/api/staff/session") {
        if (request.method !== "GET") {
          return Response.json({ error: "method_not_allowed" }, {
            status: 405, headers: { ...NO_STORE, Allow: "GET" }
          });
        }

        let auth;
        try {
          auth = createAuth(env);
        } catch {
          return Response.json({ error: "manager_auth_not_configured" }, {
            status: 503, headers: NO_STORE
          });
        }

        const result = await auth.authorize(request, "applications:read");
        if (!result.principal) {
          return Response.json({ error: "unauthorized" }, {
            status: 401, headers: NO_STORE
          });
        }
        if (!result.allowed) {
          return Response.json({ error: "staff_access_denied" }, {
            status: 403, headers: NO_STORE
          });
        }

        return Response.json({
          authenticated: true,
          staff: true,
          roles: result.roles
        }, { headers: NO_STORE });
      }

      if (url.pathname.startsWith("/api/")) {
        return Response.json(
          { error: "manager_api_not_configured" },
          { status: 503, headers: NO_STORE },
        );
      }

      return Response.json({ error: "not_found" }, {
        status: 404, headers: NO_STORE
      });
    },
  };
}

export default createWorker();
