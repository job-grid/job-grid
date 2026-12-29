// Server-owned route policy registry. This file does not enable routes by itself.
// A route must be explicitly implemented in index.js before it can serve requests.
const policies = [
  { method: "GET", path: "/api/staff/session", capability: "applications:read", state: "implemented" },
  { method: "GET", path: "/api/applications", capability: "applications:read", state: "planned" },
  { method: "GET", path: "/api/applications/:id", capability: "applications:read", state: "planned" },
  { method: "POST", path: "/api/applications/:id/status", capability: "applications:update", state: "planned" },
  { method: "POST", path: "/api/applications/:id/notes", capability: "applications:notes:write", state: "planned" },
  { method: "POST", path: "/api/applications/:id/cv-link", capability: "applications:cv:read", state: "planned" },
  { method: "GET", path: "/api/jobs/drafts", capability: "jobs:drafts:read", state: "planned" },
  { method: "POST", path: "/api/jobs/drafts", capability: "jobs:drafts:write", state: "planned" },
  { method: "PATCH", path: "/api/jobs/:id/draft", capability: "jobs:drafts:write", state: "planned" },
  { method: "POST", path: "/api/jobs/:id/source-verification", capability: "sources:verify", state: "planned" },
  { method: "POST", path: "/api/jobs/:id/publish", capability: "jobs:publish", state: "planned" },
  { method: "POST", path: "/api/jobs/:id/close", capability: "jobs:close", state: "planned" },
  { method: "GET", path: "/api/team", capability: "team:manage", state: "planned" },
  { method: "POST", path: "/api/team/invites", capability: "team:manage", state: "planned" },
];

export const MANAGER_ROUTE_POLICIES = Object.freeze(
  policies.map(policy => Object.freeze({ ...policy }))
);

function compilePath(path) {
  const escaped = path.split("/").map(segment => {
    if (segment.startsWith(":")) return "[^/]+";
    return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("/");
  return new RegExp("^" + escaped + "/?$");
}

/** Return a server-owned policy for an exact method/path pair, or null. */
export function findManagerRoutePolicy(method, pathname) {
  if (typeof method !== "string" || typeof pathname !== "string") return null;
  const verb = method.toUpperCase();
  for (const policy of MANAGER_ROUTE_POLICIES) {
    if (policy.method === verb && compilePath(policy.path).test(pathname)) return policy;
  }
  return null;
}

/** Planned entries are intentionally not dispatchable until implemented. */
export function isManagerRouteImplemented(method, pathname) {
  return findManagerRoutePolicy(method, pathname)?.state === "implemented";
}
