import { hasCapability, ROLE_CAPABILITIES } from "./auth.js";

const APPROVED_MANAGER_ROLES = new Set(Object.keys(ROLE_CAPABILITIES));
// Valid production roles used by separate workflows, not by the Manager API.
// They are ignored for Manager authorization and never grant capabilities.
const OTHER_PRODUCTION_ROLES = new Set(["source_admin", "collector"]);

/**
 * Resolve staff roles using a trusted server-side data adapter.
 * The adapter must query only staff_roles.role for the authenticated user_id.
 * Never pass a browser-supplied user ID or role list to this function.
 */
export async function loadTrustedStaffRoles(authenticatedUserId, roleStore) {
  if (typeof authenticatedUserId !== "string" || !authenticatedUserId.trim() ||
      !roleStore || typeof roleStore.findRolesForUser !== "function") {
    return [];
  }

  try {
    const rows = await roleStore.findRolesForUser(authenticatedUserId);
    if (!Array.isArray(rows)) return [];
    const roles = [];
    for (const row of rows) {
      if (!row || typeof row.role !== "string") return [];
      if (OTHER_PRODUCTION_ROLES.has(row.role)) continue;
      if (!APPROVED_MANAGER_ROLES.has(row.role)) {
        // Unknown role data fails closed rather than being promoted.
        return [];
      }
      if (!roles.includes(row.role)) roles.push(row.role);
    }
    return roles;
  } catch {
    // Database errors, timeouts and permission failures never grant access.
    return [];
  }
}

/**
 * Capability decision combines a verified JWT subject with a fresh trusted
 * role lookup. JWT metadata and caller-provided roles are intentionally ignored.
 */
export async function authorizeStaffCapability(principal, capability, roleStore) {
  if (!principal || typeof principal.sub !== "string" || !principal.sub.trim() ||
      typeof capability !== "string" || !capability) {
    return { allowed: false, roles: [] };
  }
  const roles = await loadTrustedStaffRoles(principal.sub, roleStore);
  return { allowed: hasCapability(roles, capability), roles };
}
