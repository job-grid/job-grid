import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const applications = await readFile(new URL("../supabase/functions/staff-applications/index.ts", import.meta.url), "utf8");
const jobs = await readFile(new URL("../supabase/functions/staff-jobs/index.ts", import.meta.url), "utf8");

test("staff application API validates bounded pagination and reports whether more records exist", () => {
  assert.match(applications, /rawLimit < 1 \|\| rawLimit > 100/);
  assert.match(applications, /rawOffset < 0/);
  assert.match(applications, /\.range\(rawOffset, rawOffset \+ rawLimit - 1\)/);
  assert.match(applications, /has_more:/);
  assert.match(applications, /count: "exact"/);
  assert.match(applications, /params.get\("verify"\) === "1"/);
  assert.match(applications, /staff_verified: true/);
});

test("staff vacancy API validates bounded pagination and reports whether more records exist", () => {
  assert.match(jobs, /rawLimit < 1 \|\| rawLimit > 100/);
  assert.match(jobs, /rawOffset < 0/);
  assert.match(jobs, /\.range\(rawOffset, rawOffset \+ rawLimit - 1\)/);
  assert.match(jobs, /has_more:/);
  assert.match(jobs, /count: "exact"/);
});

test("staff edge functions default to the canonical singular Job-Grid domain", () => {
  assert.match(applications, /https:\/\/job-grid\.co\.ke/);
  assert.match(jobs, /https:\/\/job-grid\.co\.ke/);
  assert.doesNotMatch(applications, /https:\/\/jobs-grid\.co\.ke/);
  assert.doesNotMatch(jobs, /https:\/\/jobs-grid\.co\.ke/);
});
