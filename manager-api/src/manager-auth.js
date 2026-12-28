import { readBearerToken, verifyAccessTokenWithJwks } from "./auth.js";
import { authorizeStaffCapability } from "./roles.js";

/**
 * Authenticate one request and authorize one named capability.
 * Configuration and adapters must be created from trusted Worker bindings.
 * The requested capability must be selected by the server route, not input
 * supplied by the browser.
 */
export async function authorizeManagerRequest(request, {
  issuer,
  audience,
  jwksResolver,
  roleStore,
  capability
} = {}) {
  if (!request || !issuer || !audience ||
      !jwksResolver || !roleStore ||
      typeof capability !== "string" || !capability) {
    return { allowed: false, principal: null, roles: [] };
  }

  const token = readBearerToken(request.headers?.get?.("authorization"));
  if (!token) return { allowed: false, principal: null, roles: [] };

  try {
    const principal = await verifyAccessTokenWithJwks(token, {
      issuer,
      audience,
      resolver: jwksResolver
    });
    const decision = await authorizeStaffCapability(principal, capability, roleStore);
    return { ...decision, principal };
  } catch {
    // Authentication, JWKS and role-store failures all deny access.
    return { allowed: false, principal: null, roles: [] };
  }
}
