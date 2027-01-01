import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCvOrphans } from "../src/cv-orphan-reconciliation.js";

const now = Date.parse("2027-01-01T12:00:00.000Z");
const oldPath = "2026-12-20/123e4567-e89b-12d3-a456-426614174000.pdf";
const recentPath = "2026-12-31/123e4567-e89b-12d3-a456-426614174001.docx";

function run(objects, statuses = {}, scanComplete = true) {
  return evaluateCvOrphans({ objects, scanComplete, referenceStatusByPath: statuses, now });
}

test("old, well-formed, unreferenced object is only reported as eligible", () => {
  const result = run([{ path: oldPath, createdAt: "2026-12-20T08:00:00Z" }], { [oldPath]: "unreferenced" });
  assert.equal(result.eligibleCount, 1);
  assert.equal(result.mode, "dry_run");
  assert.equal(result.deletionPerformed, false);
  assert.equal(JSON.stringify(result).includes(oldPath), false);
});

test("referenced objects are preserved", () => {
  const result = run([{ path: oldPath, createdAt: "2026-12-20T08:00:00Z" }], { [oldPath]: "referenced" });
  assert.equal(result.referencedCount, 1);
  assert.equal(result.eligibleCount, 0);
});

test("objects inside the seven-day grace period are preserved", () => {
  const result = run([{ path: recentPath, createdAt: "2026-12-31T08:00:00Z" }], { [recentPath]: "unreferenced" });
  assert.equal(result.tooNewCount, 1);
  assert.equal(result.eligibleCount, 0);
});

test("malformed object paths are never eligible", () => {
  const result = run([{ path: "private-applications/person-cv.pdf", createdAt: "2026-12-01T00:00:00Z" }]);
  assert.equal(result.malformedCount, 1);
  assert.equal(result.eligibleCount, 0);
});

test("unknown database lookup is preserved as indeterminate", () => {
  const result = run([{ path: oldPath, createdAt: "2026-12-20T08:00:00Z" }], { [oldPath]: "unknown" });
  assert.equal(result.indeterminateCount, 1);
  assert.equal(result.eligibleCount, 0);
});

test("incomplete storage scan blocks every eligibility decision", () => {
  const result = run([{ path: oldPath, createdAt: "2026-12-20T08:00:00Z" }], { [oldPath]: "unreferenced" }, false);
  assert.equal(result.scanComplete, false);
  assert.equal(result.eligibleCount, 0);
  assert.equal(result.indeterminateCount, 1);
});

test("duplicate storage paths are always indeterminate", () => {
  const objects = [
    { path: oldPath, createdAt: "2026-12-20T08:00:00Z" },
    { path: oldPath, createdAt: "2026-12-20T08:00:00Z" },
  ];
  const result = run(objects, { [oldPath]: "unreferenced" });
  assert.equal(result.duplicateCount, 2);
  assert.equal(result.eligibleCount, 0);
});

test("invalid metadata is indeterminate and never eligible", () => {
  const result = run([{ path: oldPath, createdAt: "not-a-date" }]);
  assert.equal(result.indeterminateCount, 1);
  assert.equal(result.eligibleCount, 0);
});

test("summary contains no object paths or applicant details", () => {
  const result = run([{ path: oldPath, createdAt: "2026-12-20T08:00:00Z" }], { [oldPath]: "unreferenced" });
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(oldPath), false);
  assert.equal(serialized.includes("applicant"), false);
});

test("invalid scan input is rejected", () => {
  assert.throws(() => evaluateCvOrphans({
    objects: [], scanComplete: "yes", referenceStatusByPath: {}, now,
  }), /invalid_reconciliation_input/);
});

test("missing reference status is indeterminate", () => {
  const result = run([{ path: oldPath, createdAt: "2026-12-20T08:00:00Z" }]);
  assert.equal(result.indeterminateCount, 1);
  assert.equal(result.eligibleCount, 0);
});

test("future-dated storage objects are preserved", () => {
  const result = run([{ path: oldPath, createdAt: "2027-01-02T08:00:00Z" }], { [oldPath]: "unreferenced" });
  assert.equal(result.tooNewCount, 1);
  assert.equal(result.eligibleCount, 0);
});

test("array and Date reference maps are rejected", () => {
  const object = [{ path: oldPath, createdAt: "2026-12-20T08:00:00Z" }];
  assert.throws(() => evaluateCvOrphans({ objects: object, scanComplete: true, referenceStatusByPath: [], now }), /invalid_reconciliation_input/);
  assert.throws(() => evaluateCvOrphans({ objects: object, scanComplete: true, referenceStatusByPath: new Date(), now }), /invalid_reconciliation_input/);
});

test("non-ISO and timezone-free timestamps are indeterminate", () => {
  for (const createdAt of ["2026-12-20", "2026-12-20T08:00:00", "20 Dec 2026"]) {
    const result = run([{ path: oldPath, createdAt }], { [oldPath]: "unreferenced" });
    assert.equal(result.indeterminateCount, 1);
    assert.equal(result.eligibleCount, 0);
  }
});

test("valid ISO timestamps with offsets remain accepted", () => {
  const result = run([{ path: oldPath, createdAt: "2026-12-20T11:00:00.123456+03:00" }], { [oldPath]: "unreferenced" });
  assert.equal(result.eligibleCount, 1);
});
