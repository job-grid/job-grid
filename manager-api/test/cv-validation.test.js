import test from "node:test";
import assert from "node:assert/strict";
import { validateCvFile } from "../src/cv-validation.js";

const fixtures = {
  pdf: Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]),
  doc: Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  docx: Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x00]),
};
const types = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

for (const extension of Object.keys(fixtures)) {
  test(`accepts a matching synthetic ${extension.toUpperCase()} signature`, () => {
    assert.equal(validateCvFile({
      bytes: fixtures[extension],
      filename: `candidate.${extension}`,
      contentType: types[extension],
    }).ok, true);
  });
}

test("rejects a renamed file with a mismatched binary signature", () => {
  assert.deepEqual(validateCvFile({
    bytes: fixtures.pdf,
    filename: "candidate.docx",
    contentType: types.docx,
  }), { ok: false, error: "invalid_cv_type" });
});

test("rejects a mismatched MIME type and unknown extension", () => {
  assert.equal(validateCvFile({
    bytes: fixtures.pdf, filename: "candidate.pdf", contentType: types.doc,
  }).ok, false);
  assert.equal(validateCvFile({
    bytes: fixtures.pdf, filename: "candidate.exe", contentType: types.pdf,
  }).ok, false);
});

test("rejects empty, non-byte, and oversized files", () => {
  assert.equal(validateCvFile({ bytes: new Uint8Array(), filename: "a.pdf", contentType: types.pdf }).ok, false);
  assert.equal(validateCvFile({ bytes: "not bytes", filename: "a.pdf", contentType: types.pdf }).ok, false);
  assert.equal(validateCvFile({
    bytes: new Uint8Array(5 * 1024 * 1024 + 1),
    filename: "a.pdf", contentType: types.pdf,
  }).ok, false);
});
