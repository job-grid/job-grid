import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../business/index.html", import.meta.url), "utf8");
const script = await readFile(new URL("../scripts/business.js", import.meta.url), "utf8");
const build = await readFile(new URL("../scripts/build.mjs", import.meta.url), "utf8");
const migration = await readFile(new URL("../docs/business-manager-migration.md", import.meta.url), "utf8");

test("business workspace is a no-index route with an explicit staff sign-in", () => {
  assert.match(html, /name="robots" content="noindex,nofollow"/);
  assert.match(html, /id="business-login-form"/);
  assert.match(html, /type="password"/);
  assert.match(html, /id="business-workspace" hidden/);
});

test("business workspace verifies authorization through the trusted staff Edge Function", () => {
  assert.match(script, /functions\/v1\/staff-applications/);
  assert.match(script, /Authorization: "Bearer " \+ session\.access_token/);
  assert.match(script, /system_admin/);
  assert.match(script, /auditor/);
  assert.doesNotMatch(script, /SUPABASE_SERVICE_ROLE_KEY/);
});

test("business route and browser module are included in the static build", () => {
  assert.match(build, /\.\.\/business\//);
  assert.match(build, /"business\.js"/);
});

test("migration plan protects private records and avoids claiming unfinished features", () => {
  assert.match(migration, /idempotent/);
  assert.match(migration, /private/);
  assert.match(migration, /Do not run production migrations/);
  assert.match(html, /They are not yet enabled here/);
});
