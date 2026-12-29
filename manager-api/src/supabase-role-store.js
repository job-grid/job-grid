const MAX_USER_ID_LENGTH = 256;
const SECRET_KEY_PREFIX = "sb_secret_";
const MAX_ROLE_RESPONSE_BYTES = 16 * 1024;
const ROLE_LOOKUP_TIMEOUT_MS = 5000;

/**
 * Create a server-only PostgREST role store.
 *
 * This adapter deliberately accepts only Supabase's newer secret API key.
 * It must be constructed inside the Worker with a Cloudflare secret; never
 * bundle it into browser code or commit its value. Secret keys bypass RLS,
 * so this adapter exposes only the narrowly filtered role lookup below.
 */
export function createSupabaseRoleStore({
  supabaseUrl,
  secretKey,
  fetchImpl = fetch
} = {}) {
  let baseUrl;
  try {
    baseUrl = new URL(supabaseUrl);
  } catch {
    throw new Error("invalid_supabase_url");
  }

  if (baseUrl.protocol !== "https:" || baseUrl.username || baseUrl.password ||
      baseUrl.search || baseUrl.hash || !baseUrl.hostname.endsWith(".supabase.co")) {
    throw new Error("invalid_supabase_url");
  }
  if (typeof secretKey !== "string" || !secretKey.startsWith(SECRET_KEY_PREFIX) ||
      secretKey.length <= SECRET_KEY_PREFIX.length) {
    throw new Error("invalid_supabase_secret_key");
  }
  if (typeof fetchImpl !== "function") throw new Error("invalid_supabase_fetch");

  const endpoint = new URL("/rest/v1/staff_roles", baseUrl);

  return Object.freeze({
    async findRolesForUser(authenticatedUserId) {
      if (typeof authenticatedUserId !== "string" ||
          !authenticatedUserId.trim() ||
          authenticatedUserId.length > MAX_USER_ID_LENGTH) {
        throw new Error("invalid_authenticated_user_id");
      }

      const url = new URL(endpoint);
      url.searchParams.set("select", "role");
      url.searchParams.set("user_id", `eq.${authenticatedUserId}`);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ROLE_LOOKUP_TIMEOUT_MS);
      try {
        const response = await fetchImpl(url.href, {
          method: "GET",
          redirect: "error",
          signal: controller.signal,
          headers: {
            accept: "application/json",
            apikey: secretKey
          }
        });
        if (!response || !response.ok || response.redirected) {
          throw new Error("supabase_role_lookup_failed");
        }
        const declaredLength = Number(response.headers?.get?.("content-length"));
        if (Number.isFinite(declaredLength) && declaredLength > MAX_ROLE_RESPONSE_BYTES) {
          throw new Error("supabase_role_response_too_large");
        }
        const body = await response.text();
        if (body.length > MAX_ROLE_RESPONSE_BYTES) {
          throw new Error("supabase_role_response_too_large");
        }
        let rows;
        try { rows = JSON.parse(body); } catch {
          throw new Error("invalid_supabase_role_response");
        }
        if (!Array.isArray(rows) || rows.length > 32) {
          throw new Error("invalid_supabase_role_response");
        }
        return rows;
      } finally {
        clearTimeout(timer);
      }
    }
  });
}
