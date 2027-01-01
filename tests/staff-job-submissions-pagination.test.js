import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [businessManager, staffApplications, staffJobs, staffJobSubmissions] = await Promise.all([
  read("../supabase/functions/business-manager/index.ts"),
  read("../supabase/functions/staff-applications/index.ts"),
  read("../supabase/functions/staff-jobs/index.ts"),
  read("../supabase/functions/staff-job-submissions/index.ts"),
]);

test("all staff and employer Edge Functions use the canonical Job-Grid production origin", () => {
  for (const source of [businessManager, staffApplications, staffJobs, staffJobSubmissions]) {
    assert.ok(source.includes('"https://jobs-grid.co.ke"'));
    assert.ok(!source.includes('"https://job-grid.co.ke"'));
    assert.match(source, /configuredOrigin && configuredOrigin !== canonicalOrigin/);
  }
});

test("Business Manager validates SITE_ORIGIN and uses the canonical origin for invitation redirects", () => {
  assert.match(businessManager, /configuredOrigin && configuredOrigin !== canonicalOrigin/);
  assert.match(businessManager, /redirectTo: origin \+/);
  assert.match(businessManager, /Access-Control-Allow-Origin": origin/);
});

test("staff job submissions reject non-canonical browser origins", () => {
  assert.match(staffJobSubmissions, /Origin not allowed/);
  assert.match(staffJobSubmissions, /req\.headers\.get\("origin"\)/);
});

test("staff job submissions validate bounded pagination and return exact totals", () => {
  assert.ok(staffJobSubmissions.includes("rawLimit<1||rawLimit>100"));
  assert.ok(staffJobSubmissions.includes("rawOffset<0"));
  assert.ok(staffJobSubmissions.includes('count:"exact"'));
  assert.ok(staffJobSubmissions.includes(".range(rawOffset,rawOffset+rawLimit-1)"));
  assert.ok(staffJobSubmissions.includes("has_more:"));
});
