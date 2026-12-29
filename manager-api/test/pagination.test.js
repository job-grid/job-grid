import test from "node:test";
import assert from "node:assert/strict";
import {
  parseApplicationPageRequest,
  createApplicationPageCursor
} from "../src/pagination.js";

const row = {
  id: "9f8f4c3d-2a1b-4c5d-8e6f-1234567890ab",
  submitted_at: "2026-12-29T10:20:30.000Z"
};

test("uses a bounded default page size", () => {
  assert.deepEqual(parseApplicationPageRequest(new URLSearchParams()), {
    ok: true, limit: 25, cursor: null
  });
});

test("accepts valid limits and caps oversized numeric limits", () => {
  assert.equal(parseApplicationPageRequest(new URLSearchParams("limit=10")).limit, 10);
  assert.equal(parseApplicationPageRequest(new URLSearchParams("limit=500")).limit, 50);
});

test("rejects malformed, zero and negative limits", () => {
  for (const value of ["0", "-1", "1.5", "1e2", "abc", ""]) {
    const result = parseApplicationPageRequest(new URLSearchParams("limit=" + encodeURIComponent(value)));
    assert.equal(result.ok, false, value);
  }
});

test("round-trips only the stable application ordering keys", () => {
  const cursor = createApplicationPageCursor(row);
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(parseApplicationPageRequest(new URLSearchParams({ cursor })), {
    ok: true,
    limit: 25,
    cursor: { submitted_at: row.submitted_at, id: row.id }
  });
});

test("rejects malformed, oversized and structurally unexpected cursors", () => {
  const malformed = [
    "not-base64!",
    "e30", // empty JSON object
    Buffer.from(JSON.stringify({ v: 2, submitted_at: row.submitted_at, id: row.id })).toString("base64url"),
    Buffer.from(JSON.stringify({ v: 1, submitted_at: row.submitted_at, id: row.id, email: "private@example.test" })).toString("base64url"),
    Buffer.from(JSON.stringify({ v: 1, submitted_at: "not-a-date", id: row.id })).toString("base64url"),
    Buffer.from(JSON.stringify({ v: 1, submitted_at: row.submitted_at, id: "not-a-uuid" })).toString("base64url")
  ];
  for (const cursor of malformed) {
    assert.deepEqual(parseApplicationPageRequest(new URLSearchParams({ cursor })), {
      ok: false, error: "invalid_cursor"
    });
  }
  assert.deepEqual(parseApplicationPageRequest(new URLSearchParams({ cursor: "a".repeat(1025) })), {
    ok: false, error: "invalid_cursor"
  });
});

test("cursor creation rejects invalid rows and non-canonical timestamps", () => {
  assert.throws(() => createApplicationPageCursor({ ...row, id: "abc" }), /invalid_application_page_row/);
  assert.throws(() => createApplicationPageCursor({ ...row, submitted_at: "2026-12-29" }), /invalid_application_page_row/);
});

test("invalid query container fails closed", () => {
  assert.deepEqual(parseApplicationPageRequest(null), {
    ok: false, error: "invalid_query"
  });
});


test("preserves PostgreSQL UTC offsets and microsecond precision in cursors", () => {
  for (const submitted_at of [
    "2026-12-29T10:20:30+00:00",
    "2026-12-29T10:20:30.123456+00:00",
    "2026-12-29T13:20:30.123456+03:00"
  ]) {
    const cursor = createApplicationPageCursor({ ...row, submitted_at });
    const parsed = parseApplicationPageRequest(new URLSearchParams({ cursor }));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.cursor.submitted_at, submitted_at);
  }
});

test("rejects timestamps without an explicit timezone or with excessive precision", () => {
  for (const submitted_at of [
    "2026-12-29T10:20:30",
    "2026-12-29T10:20:30.1234567Z",
    "2026-12-29"
  ]) {
    assert.throws(
      () => createApplicationPageCursor({ ...row, submitted_at }),
      /invalid_application_page_row/
    );
  }
});
