import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const submit = await readFile(new URL("../supabase/functions/submit-application/index.ts", import.meta.url), "utf8");
const page = await readFile(new URL("../apply.html", import.meta.url), "utf8");
const script = await readFile(new URL("../scripts/apply.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20270102143000_applicant_fee_daraja_ledger.sql", import.meta.url), "utf8");

test("application API requires a matching verified fee entitlement before CV upload", () => {
  assert.match(submit, /from\("applicant_fee_entitlements"\)/);
  assert.match(submit, /\.eq\("normalized_email", email\)/);
  assert.match(submit, /entitlement\.phone_e164 !== phoneE164/);
  assert.ok(submit.includes(String.raw`value.replace(/[\s()-]/g, "")`));
  assert.ok(submit.includes(String.raw`/^\+254[17][0-9]{8}$/`));
  assert.ok(submit.includes("return json(402,"));
  assert.ok(submit.indexOf("applicant_fee_entitlements") < submit.indexOf('storage.from("candidate-cvs").upload'));
  assert.ok(submit.includes("p_applicant_fee_payment_id: entitlement.payment_id"));
});

test("candidate form initiates and polls server-verified M-Pesa payment", () => {
  assert.match(page, /One-time applicant fee: KSh 3,500/);
  assert.match(script, /functions\/v1\/mpesa-payments/);
  assert.match(script, /action: "initiate"/);
  assert.match(script, /action: "status"/);
  assert.match(script, /check\.fee_paid/);
  assert.match(script, /do not pay again/i);
});

test("payment entitlement is tied to one successful payment record", () => {
  assert.match(migration, /payment_id uuid NOT NULL UNIQUE REFERENCES public\.applicant_fee_payments/);
  assert.match(migration, /normalized_email text NOT NULL UNIQUE/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.settle_applicant_fee_payment/);
});
