import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/staff-job-submissions/index.ts", import.meta.url), "utf8");

test("staff job submissions use the canonical Job-Grid CORS origin", () => {
  assert.match(source, /https:\\/\\/job-grid\\.co\\.ke/);
  assert.doesNotMatch(source, /https:\\/\\/jobs-grid\\.co\\.ke/);
});

test("staff job submissions validate bounded pagination and return exact totals", () => {
  assert.match(source, /rawLimit<1\\|\\|rawLimit>100/);
  assert.match(source, /rawOffset<0/);
  assert.match(source, /count:"exact"/);
  assert.match(source, /\\.range\\(rawOffset,rawOffset\\+rawLimit-1\\)/);
  assert.match(source, /has_more:/);
});
