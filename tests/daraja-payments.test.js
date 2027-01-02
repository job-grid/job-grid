import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../supabase/migrations/20270102143000_applicant_fee_daraja_ledger.sql", import.meta.url), "utf8");
const handler = await readFile(new URL("../supabase/functions/mpesa-payments/index.ts", import.meta.url), "utf8");
const config = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");
const docs = await readFile(new URL("../docs/payments/daraja-applicant-fee.md", import.meta.url), "utf8");

test("applicant fee is fixed at KSh 3,500 in database and server", () => {
  assert.match(migration, /amount_kes integer NOT NULL DEFAULT 3500 CHECK \(amount_kes = 3500\)/);
  assert.match(handler, /Amount: 3500/);
  assert.ok(handler.includes('timeZone: "Africa/Nairobi"'));
  assert.match(handler, /recentAttempts/);
  assert.match(handler, /p_amount_kes: 3500/);
  assert.doesNotMatch(handler, /body\.amount/);
  assert.match(handler, /MPESA_ENVIRONMENT.*production/);
  assert.match(handler, /https:\/\/api\.safaricom\.co\.ke/);
  assert.doesNotMatch(handler, /sandbox\.safaricom\.co\.ke/);
  assert.match(docs, /live Safaricom Daraja API only/);
});

test("payment ledger and entitlement tables deny browser roles", () => {
  for (const table of ["applicant_fee_payments", "applicant_fee_entitlements"]) {
    assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`));
    assert.match(migration, new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM PUBLIC, anon, authenticated`));
  }
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.settle_applicant_fee_payment[\s\S]*TO service_role/);
});

test("native Daraja callback is correlated and verified before entitlement", () => {
  assert.match(handler, /body\?\.Body\?\.stkCallback/);
  assert.match(handler, /CheckoutRequestID/);
  assert.match(handler, /queryStkStatus\(token, payment\.checkout_request_id\)/);
  assert.match(handler, /String\(verified\.ResultCode\) !== "0"/);
  assert.match(handler, /settle_applicant_fee_payment/);
  assert.ok(handler.indexOf("queryStkStatus(token, payment.checkout_request_id)") < handler.indexOf("settle_applicant_fee_payment"));
});

test("payment initiation uses server-owned Daraja credentials and fixed callback configuration", () => {
  for (const key of ["MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_PASSKEY", "MPESA_CALLBACK_URL"]) {
    assert.ok(handler.includes(key));
    assert.ok(docs.includes(key));
  }
  assert.match(config, /\[functions\.mpesa-payments\]\s+verify_jwt = false/);
  assert.doesNotMatch(handler, /console\.(log|error)\(.*(secret|passkey|consumer)/i);
});

test("payment idempotency keys cannot be reused across applicant identities", () => {
  assert.match(handler, /existing\.normalized_email !== email \|\| existing\.phone_e164 !== phone/);
  assert.match(handler, /payment request belongs to different applicant details/);
  assert.match(handler, /existingError/);
});

test("email entitlement is unique and can be reused across applications", () => {
  assert.match(migration, /normalized_email text NOT NULL UNIQUE/);
  assert.match(handler, /applicant_fee_entitlements/);
  assert.match(handler, /fee_paid: true/);
});

test("Daraja OAuth and local configuration complete before an open payment is reserved", () => {
  const oauth = handler.indexOf("const token = await accessToken();", handler.indexOf("const idempotencyKey"));
  const insert = handler.indexOf('.insert({ idempotency_key: idempotencyKey', handler.indexOf("const idempotencyKey"));
  const stk = handler.indexOf('/mpesa/stkpush/v1/processrequest');
  assert.ok(oauth !== -1 && insert !== -1 && stk !== -1);
  assert.ok(oauth < insert, "OAuth must succeed before inserting the open payment row");
  assert.ok(insert < stk, "the payment row must be reserved before sending the STK request");
  assert.match(handler, /transport failure is ambiguous/);
  assert.match(handler, /never mark an uncertain request failed or automatically resend it/);
});

test("only a definitive Daraja rejection marks an initiated STK request failed", () => {
  const rejection = handler.indexOf('if (!response.ok || result.ResponseCode !== "0"');
  const failureUpdate = handler.indexOf('status: "failed"', rejection);
  assert.ok(rejection !== -1 && failureUpdate > rejection);
  assert.match(handler, /Payment request was started but could not be saved/);
});
