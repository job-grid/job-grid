import test from "node:test";
import assert from "node:assert/strict";
import {verifyAccessToken,verifyAccessTokenWithJwks,hasCapability,readBearerToken} from "../src/auth.js";
const enc=new TextEncoder(), b64=v=>Buffer.from(v).toString("base64url"), part=v=>b64(enc.encode(JSON.stringify(v)));
async function make(claimOverrides={},alg="RS256") {
 const pair=alg==="RS256"
  ? await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"])
  : await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey); Object.assign(jwk,{kid:"synthetic-key",use:"sig",alg});
 const now=1800000000, claims={iss:"https://synthetic.example/auth/v1",aud:"authenticated",sub:"synthetic-user",iat:now-5,exp:now+300,...claimOverrides};
 const input=part({alg,typ:"JWT",kid:"synthetic-key"})+"."+part(claims);
 const sig=await crypto.subtle.sign(alg==="RS256"?{name:"RSASSA-PKCS1-v1_5"}:{name:"ECDSA",hash:"SHA-256"},pair.privateKey,enc.encode(input));
 return {token:input+"."+b64(sig),options:{issuer:"https://synthetic.example/auth/v1",audience:"authenticated",jwks:{keys:[jwk]},now}};
}
test("valid RS256 and ES256 signatures verify",async()=>{for(const alg of ["RS256","ES256"]){const f=await make({},alg);assert.equal((await verifyAccessToken(f.token,f.options)).sub,"synthetic-user");}});
test("malformed, oversized and unconfigured tokens fail closed",async()=>{const f=await make();await assert.rejects(verifyAccessToken("a.b",f.options),/invalid_token/);await assert.rejects(verifyAccessToken("x".repeat(16385),f.options),/invalid_token/);await assert.rejects(verifyAccessToken(f.token,{}),/auth_not_configured/);});
test("unsigned and shared-secret algorithms are rejected",async()=>{const f=await make();for(const alg of ["none","HS256"]){const token=part({alg,kid:"synthetic-key"})+"."+part({sub:"x"})+".AA";await assert.rejects(verifyAccessToken(token,f.options),/unsupported_token_algorithm/);}});
test("unknown key and altered claims are rejected",async()=>{const f=await make();await assert.rejects(verifyAccessToken(f.token,{...f.options,jwks:{keys:[]}}),/signing_key_not_found/);const p=f.token.split(".");p[1]=part({iss:f.options.issuer,aud:"authenticated",sub:"tampered",exp:f.options.now+30});await assert.rejects(verifyAccessToken(p.join("."),f.options),/invalid_signature/);});
test("issuer, audience, expiry, nbf and subject are checked",async()=>{const cases=[[{iss:"wrong"},/invalid_issuer/],[{aud:"wrong"},/invalid_audience/],[{exp:1},/token_expired/],[{nbf:1800000001},/token_not_yet_valid/],[{sub:""},/invalid_subject/]];for(const [claims,error] of cases){const f=await make(claims);await assert.rejects(verifyAccessToken(f.token,f.options),error);}});
test("capabilities are explicit and auditor remains read-only",()=>{assert.equal(hasCapability(["auditor"],"applications:read"),true);assert.equal(hasCapability(["auditor"],"applications:update"),false);assert.equal(hasCapability(["auditor"],"applications:cv:read"),false);assert.equal(hasCapability(["auditor"],"jobs:drafts:read"),false);assert.equal(hasCapability(["auditor"],"audit:read"),true);assert.equal(hasCapability(["reviewer"],"applications:cv:read"),true);assert.equal(hasCapability(["publisher"],"jobs:publish"),true);assert.equal(hasCapability(["publisher"],"team:manage"),false);assert.equal(hasCapability(["admin"],"team:manage"),false);assert.equal(hasCapability(["system_admin"],"team:manage"),true);assert.equal(hasCapability(null,"x"),false);});
test("Bearer parser rejects ambiguous or malformed credentials",()=>{assert.equal(readBearerToken("Bearer abc.def_123-xyz"),"abc.def_123-xyz");for(const value of ["Basic abc","Bearer two words","Bearer a, Bearer b",null])assert.equal(readBearerToken(value),null);});

test("trusted JWKS resolver supplies the key used for full token verification",async()=>{
 const f=await make();
 let requested;
 const resolver={resolve:async(kid,alg)=>{requested={kid,alg};return f.options.jwks.keys[0];}};
 const verified=await verifyAccessTokenWithJwks(f.token,{issuer:f.options.issuer,audience:f.options.audience,resolver,now:f.options.now});
 assert.equal(verified.sub,"synthetic-user");
 assert.deepEqual(requested,{kid:"synthetic-key",alg:"RS256"});
});
test("JWKS integration fails closed when resolver is absent or returns no trusted key",async()=>{
 const f=await make();
 await assert.rejects(verifyAccessTokenWithJwks(f.token,{issuer:f.options.issuer,audience:f.options.audience}),/auth_not_configured/);
 const resolver={resolve:async()=>{throw new Error("signing_key_not_found");}};
 await assert.rejects(verifyAccessTokenWithJwks(f.token,{issuer:f.options.issuer,audience:f.options.audience,resolver}),/signing_key_not_found/);
});
