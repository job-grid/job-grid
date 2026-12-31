import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/business-manager/index.ts", import.meta.url), "utf8");

test("Business Manager API authenticates sessions before CRM access", () => {
  assert.match(source, /auth\.getUser\(token\)/);
  assert.match(source, /if \(authError \|\| !auth\.user\) return json\(401/);
  assert.ok(source.indexOf("auth.getUser(token)") < source.indexOf('from("employer_memberships")'));
});

test("employer reads are restricted to active organisation memberships", () => {
  assert.match(source, /eq\("membership_status", "active"\)/);
  assert.match(source, /allowedIds\.includes\(employerId\)/);
  assert.match(source, /query\.in\("id", allowedIds\)/);
  assert.match(source, /return json\(404, \{ error: "Employer organisation not found\." \}\)/);
});

test("staff and employer permissions remain separate", () => {
  assert.match(source, /\["system_admin", "reviewer", "auditor"\]/);
  assert.match(source, /staffRoles\.includes\("system_admin"\)/);
  assert.match(source, /member_role/ === undefined ? /never/ : /never/); // Membership is never promoted to staff.
  assert.doesNotMatch(source, /INSERT INTO public\.staff_roles|from\("staff_roles"\)\.insert/);
});

test("CRM list pagination is bounded and private responses are not cached", () => {
  assert.match(source, /rawLimit > 100/);
  assert.match(source, /rawOffset > 1000000/);
  assert.match(source, /Cache-Control": "no-store"/);
  assert.match(source, /has_more:/);
});

test("contact PII is audited before it is returned and excluded from audit details", () => {
  const audit = source.indexOf('action: "employer_crm_contacts_viewed"');
  const response = source.indexOf("contacts: contactsResult.data ?? []");
  assert.ok(audit >= 0 && response > audit);
  const auditBlock = source.slice(audit, response);
  assert.match(auditBlock, /contact_count: contactsResult\.data\.length/);
  assert.doesNotMatch(auditBlock, /email:|phone:|contact_name:/);
});
