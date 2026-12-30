import test from "node:test";
import assert from "node:assert/strict";
import { parsePublicApplicationMultipart } from "../src/public-application.js";

const pdf = new File(
  [Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])],
  "candidate.pdf",
  { type: "application/pdf" },
);

function request(entries) {
  const form = new FormData();
  for (const [key, value] of entries) form.append(key, value);
  return new Request("https://manager.example.test/api/public/applications", {
    method: "POST",
    body: form,
  });
}

const validEntries = () => [
  ["full_name", "Example Candidate"],
  ["email", "candidate@example.test"],
  ["phone", "+254700000000"],
  ["country_code", "KE"],
  ["city", "Kakamega"],
  ["preferred_destinations", '[{"country_code":"CA","city":"Toronto"}]'],
  ["experience_summary", "Synthetic work experience with relevant responsibilities."],
  ["skills", "Communication and teamwork"],
  ["consent", "on"],
  ["cv", pdf],
];

test("parses and validates a synthetic multipart application and CV", async () => {
  const result = await parsePublicApplicationMultipart(request(validEntries()));
  assert.equal(result.ok, true);
  assert.equal(result.fields.email, "candidate@example.test");
  assert.equal(result.fields.countryCode, "KE");
  assert.equal(result.fields.cv.extension, "pdf");
  assert.equal(result.fields.cv.bytes.length, 8);
});

test("rejects non-multipart requests", async () => {
  const result = await parsePublicApplicationMultipart(new Request(
    "https://manager.example.test/api/public/applications",
    { method: "POST", body: "not multipart" },
  ));
  assert.deepEqual(result, { ok: false, status: 415, error: "multipart_required" });
});

test("rejects duplicate and unexpected fields", async () => {
  const duplicate = validEntries();
  duplicate.push(["email", "second@example.test"]);
  assert.equal((await parsePublicApplicationMultipart(request(duplicate))).error, "duplicate_form_field");

  const unexpected = validEntries();
  unexpected.push(["admin", "true"]);
  assert.equal((await parsePublicApplicationMultipart(request(unexpected))).error, "unexpected_form_field");
});

test("rejects malformed destination JSON and repeated destination countries", async () => {
  const malformed = validEntries().map(([key, value]) =>
    key === "preferred_destinations" ? [key, "{"] : [key, value]);
  assert.equal((await parsePublicApplicationMultipart(request(malformed))).error, "invalid_preferred_destinations");

  const repeated = validEntries().map(([key, value]) =>
    key === "preferred_destinations"
      ? [key, '[{"country_code":"CA"},{"country_code":"CA"}]']
      : [key, value]);
  assert.equal((await parsePublicApplicationMultipart(request(repeated))).error, "invalid_preferred_destinations");
});

test("rejects a CV whose extension and binary signature do not agree", async () => {
  const entries = validEntries().map(([key, value]) =>
    key === "cv"
      ? [key, new File(["not a pdf"], "fake.pdf", { type: "application/pdf" })]
      : [key, value]);
  const result = await parsePublicApplicationMultipart(request(entries));
  assert.equal(result.ok, false);
  assert.equal(result.error, "invalid_cv_type");
});

test("honeypot returns a fake accepted result without normalized applicant fields", async () => {
  const entries = validEntries().filter(([key]) => key !== "cv");
  entries.push(["website", "bot-filled"]);
  const result = await parsePublicApplicationMultipart(request(entries));
  assert.deepEqual(result, { ok: true, honeypot: true });
});
