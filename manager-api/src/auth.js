const encoder = new TextEncoder();
function decodePart(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_token");
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, c => c.charCodeAt(0))));
}
export async function verifyAccessToken(token, options) {
  if (typeof token !== "string" || token.length > 16384) throw new Error("invalid_token");
  if (!options?.issuer || !options?.audience || !Array.isArray(options?.jwks?.keys)) throw new Error("auth_not_configured");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(p => !p)) throw new Error("invalid_token");
  let header, claims;
  try { header = decodePart(parts[0]); claims = decodePart(parts[1]); } catch { throw new Error("invalid_token"); }
  if (!["RS256", "ES256"].includes(header.alg) || typeof header.kid !== "string") throw new Error("unsupported_token_algorithm");
  if (header.typ && header.typ !== "JWT") throw new Error("invalid_token_type");
  const jwk = options.jwks.keys.find(k => k.kid === header.kid && k.use !== "enc" && (!k.alg || k.alg === header.alg));
  if (!jwk) throw new Error("signing_key_not_found");
  const isRsa = header.alg === "RS256";
  const importAlg = isRsa ? {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"} : {name:"ECDSA",namedCurve:"P-256"};
  const verifyAlg = isRsa ? {name:"RSASSA-PKCS1-v1_5"} : {name:"ECDSA",hash:"SHA-256"};
  let key, signature;
  try {
    key = await crypto.subtle.importKey("jwk", jwk, importAlg, false, ["verify"]);
    const raw = atob(parts[2].replace(/-/g,"+").replace(/_/g,"/") + "=".repeat((4-parts[2].length%4)%4));
    signature = Uint8Array.from(raw, c => c.charCodeAt(0));
  } catch { throw new Error("invalid_signing_key_or_signature"); }
  if (!await crypto.subtle.verify(verifyAlg,key,signature,encoder.encode(parts[0]+"."+parts[1]))) throw new Error("invalid_signature");
  const now = options.now ?? Math.floor(Date.now()/1000);
  if (claims.iss !== options.issuer) throw new Error("invalid_issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(options.audience)) throw new Error("invalid_audience");
  if (typeof claims.sub !== "string" || !claims.sub) throw new Error("invalid_subject");
  if (!Number.isFinite(claims.exp) || now >= claims.exp) throw new Error("token_expired");
  if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || now < claims.nbf)) throw new Error("token_not_yet_valid");
  if (claims.iat !== undefined && (!Number.isFinite(claims.iat) || claims.iat > now+60)) throw new Error("invalid_issued_at");
  return {sub:claims.sub, claims};
}

// The resolver is constructed from trusted deployment configuration, never from token claims.
export async function verifyAccessTokenWithJwks(token, {issuer, audience, resolver, now} = {}) {
  if (!issuer || !audience || !resolver || typeof resolver.resolve !== "function") {
    throw new Error("auth_not_configured");
  }
  if (typeof token !== "string" || token.length > 16384) throw new Error("invalid_token");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) throw new Error("invalid_token");
  let header;
  try { header = decodePart(parts[0]); } catch { throw new Error("invalid_token"); }
  if (!["RS256", "ES256"].includes(header.alg) || typeof header.kid !== "string" || (header.typ && header.typ !== "JWT")) {
    throw new Error("unsupported_token_algorithm");
  }
  const key = await resolver.resolve(header.kid, header.alg);
  return verifyAccessToken(token, {issuer, audience, jwks:{keys:[key]}, now});
}
export const ROLE_CAPABILITIES = Object.freeze({
  reviewer:["applications:read","applications:update","applications:cv:read","applications:notes:write","jobs:drafts:read","jobs:drafts:write","sources:verify"],
  publisher:["applications:read","applications:update","jobs:drafts:read","jobs:drafts:write","jobs:publish","jobs:close","sources:verify"],
  system_admin:["applications:read","applications:update","applications:cv:read","applications:notes:write","jobs:drafts:read","jobs:drafts:write","jobs:publish","jobs:close","sources:verify","team:manage"],
  auditor:["applications:read","jobs:drafts:read","audit:read"]
});
export function hasCapability(roles, capability) {
  return Array.isArray(roles) && roles.some(role => Object.hasOwn(ROLE_CAPABILITIES,role) && ROLE_CAPABILITIES[role].includes(capability));
}
export function readBearerToken(header) {
  const match = typeof header === "string" ? /^Bearer ([A-Za-z0-9._~-]+)$/i.exec(header) : null;
  return match ? match[1] : null;
}
