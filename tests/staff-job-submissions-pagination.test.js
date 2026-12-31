import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/staff-job-submissions/index.ts", import.meta.url), "utf8");

test("staff job submissions use the canonical Job-Grid CORS origin", () => {
  assert.ok(source.includes('"https://job-grid.co.ke"'));
  assert.ok(!source.includes('"https://jobs-grid.co.ke"'));
});

test("staff job submissions validate bounded pagination and return exact totals", () => {
  assert.ok(source.includes("rawLimit<1||rawLimit>100"));
  assert.ok(source.includes("rawOffset<0"));
  assert.ok(source.includes('count:"exact"'));
  assert.ok(source.includes(".range(rawOffset,rawOffset+rawLimit-1)"));
  assert.ok(source.includes("has_more:"));
});
