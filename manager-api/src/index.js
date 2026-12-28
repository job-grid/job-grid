/**
 * Job-Grid Business Manager API.
 *
 * Safe bootstrap only: no database bindings, secrets, auth shortcuts, or
 * applicant data access are enabled. Protected routes remain unavailable
 * until isolated staging and the reviewed auth/capability adapters exist.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/api/health") {
      return Response.json(
        { status: "ok", service: "job-grid-manager-api", mode: "bootstrap" },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (url.pathname.startsWith("/api/")) {
      return Response.json(
        { error: "manager_api_not_configured" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    return Response.json(
      { error: "not_found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  },
};
