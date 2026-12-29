const MAX_JWKS_BYTES = 64 * 1024;
const MAX_KEYS = 20;
const DEFAULT_TTL_MS = 5 * 60 * 1000;

async function readBoundedText(response, maxBytes, errorCode) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let result = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel(errorCode).catch(() => {});
        throw new Error(errorCode);
      }
      result += decoder.decode(part.value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}


function validateIssuer(issuer) {
  let url;
  try { url = new URL(issuer); } catch { throw new Error("invalid_auth_issuer"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("invalid_auth_issuer");
  }
  return url;
}

function validateJwks(payload) {
  if (!payload || !Array.isArray(payload.keys) || payload.keys.length === 0 || payload.keys.length > MAX_KEYS) {
    throw new Error("invalid_jwks_document");
  }
  const seen = new Set();
  const keys = payload.keys.filter(key => {
    if (!key || typeof key !== "object" || typeof key.kid !== "string" || !key.kid ||
        !["RSA", "EC"].includes(key.kty) || (key.use && key.use !== "sig") ||
        (key.key_ops && (!Array.isArray(key.key_ops) || !key.key_ops.includes("verify")))) return false;
    if (seen.has(key.kid)) throw new Error("duplicate_jwks_key_id");
    seen.add(key.kid);
    if (key.alg && !["RS256", "ES256"].includes(key.alg)) return false;
    if (key.kty === "RSA" && (!key.n || !key.e)) return false;
    if (key.kty === "EC" && (key.crv !== "P-256" || !key.x || !key.y)) return false;
    return true;
  });
  if (!keys.length) throw new Error("no_supported_signing_keys");
  return { keys };
}

export function createJwksResolver({
  issuer,
  fetchImpl = fetch,
  now = () => Date.now(),
  ttlMs = DEFAULT_TTL_MS,
  timeoutMs = 3000
} = {}) {
  const issuerUrl = validateIssuer(issuer);
  if (typeof fetchImpl !== "function" || !Number.isFinite(ttlMs) || ttlMs < 1000 ||
      !Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 10000) {
    throw new Error("invalid_jwks_resolver_config");
  }
  const jwksUrl = new URL("./.well-known/jwks.json", issuerUrl.href.endsWith("/") ? issuerUrl : new URL(issuerUrl.href + "/"));
  let cached = null;
  let expiresAt = 0;
  let inFlight = null;

  async function load(force = false) {
    if (!force && cached && now() < expiresAt) return cached;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(jwksUrl.href, {
          method: "GET",
          headers: { accept: "application/json" },
          redirect: "error",
          signal: controller.signal
        });
        if (!response || !response.ok || response.redirected) throw new Error("jwks_fetch_failed");
        const length = Number(response.headers?.get?.("content-length"));
        if (Number.isFinite(length) && length > MAX_JWKS_BYTES) throw new Error("jwks_response_too_large");
        const body = await readBoundedText(response, MAX_JWKS_BYTES, "jwks_response_too_large");
        let parsed;
        try { parsed = JSON.parse(body); } catch { throw new Error("invalid_jwks_document"); }
        const valid = validateJwks(parsed);
        cached = valid;
        expiresAt = now() + ttlMs;
        return cached;
      } finally {
        clearTimeout(timer);
        inFlight = null;
      }
    })();
    return inFlight;
  }

  return Object.freeze({
    async getJwks() { return load(false); },
    async refresh() { return load(true); },
    async resolve(kid, alg) {
      if (typeof kid !== "string" || !kid || !["RS256", "ES256"].includes(alg)) throw new Error("invalid_signing_key_request");
      let set = await load(false);
      let key = set.keys.find(item => item.kid === kid && (!item.alg || item.alg === alg) &&
        ((alg === "RS256" && item.kty === "RSA") || (alg === "ES256" && item.kty === "EC")));
      if (!key) {
        set = await load(true);
        key = set.keys.find(item => item.kid === kid && (!item.alg || item.alg === alg) &&
          ((alg === "RS256" && item.kty === "RSA") || (alg === "ES256" && item.kty === "EC")));
      }
      if (!key) throw new Error("signing_key_not_found");
      return key;
    }
  });
}
