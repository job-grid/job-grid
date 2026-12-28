const MAX_USER_ID_LENGTH = 256;
const SECRET_KEY_PREFIX = "sb_secret_";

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

      const response = await fetchImpl(url.href, {
        method: "GET",
        redirect: "error",
        headers: {
          accept: "application/json",
          apikey: secretKey
        }
      });
      if (!response || !response.ok) throw new Error("supabase_role_lookup_failed");

      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("invalid_supabase_role_response");
      return rows;
    }
  });
}
