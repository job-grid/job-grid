import { createJwksResolver } from "./jwks.js";
import { createSupabaseRoleStore } from "./supabase-role-store.js";
import { authorizeManagerRequest } from "./manager-auth.js";

/**
 * Build the Manager auth dependencies from trusted Worker environment values.
 * SUPABASE_SECRET_KEY must be a Cloudflare Worker secret, never a plain
 * variable, browser value, repository file or Pages build-time setting.
 *
 * This factory does not provision/configure any Worker secret and performs
 * no network request until the returned authorize function is called.
 */
export function createManagerAuthFromEnv(env, {
  fetchImpl = fetch,
  now,
  jwksTtlMs,
  jwksTimeoutMs
} = {}) {
  const supabaseUrl = env?.SUPABASE_URL;
  const secretKey = env?.SUPABASE_SECRET_KEY;
  if (typeof supabaseUrl !== "string" || !supabaseUrl ||
      typeof secretKey !== "string" || !secretKey) {
    throw new Error("manager_auth_environment_missing");
  }

  const base = new URL(supabaseUrl);
  if (base.protocol !== "https:" || base.username || base.password ||
      base.search || base.hash || !base.hostname.endsWith(".supabase.co")) {
    throw new Error("invalid_supabase_url");
  }
  const issuer = new URL("/auth/v1", base).href.replace(/\/$/, "");
  const jwksResolver = createJwksResolver({
    issuer,
    fetchImpl,
    ...(now ? { now } : {}),
    ...(jwksTtlMs ? { ttlMs: jwksTtlMs } : {}),
    ...(jwksTimeoutMs ? { timeoutMs: jwksTimeoutMs } : {})
  });
  const roleStore = createSupabaseRoleStore({
    supabaseUrl: base.href,
    secretKey,
    fetchImpl
  });

  return Object.freeze({
    authorize(request, capability) {
      return authorizeManagerRequest(request, {
        issuer,
        audience: "authenticated",
        jwksResolver,
        roleStore,
        capability
      });
    }
  });
}
