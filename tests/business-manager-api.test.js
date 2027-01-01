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


test("POST mutations are authenticated and use a narrow action allowlist", () => {
  assert.match(source, /Access-Control-Allow-Methods": "GET, POST, OPTIONS"/);
  assert.match(source, /if \(req\.method !== "GET" && req\.method !== "POST"\)/);
  assert.match(source, /action === "register_organisation"/);
  assert.match(source, /action === "save_contact"/);
  assert.match(source, /Choose a supported Business Manager action/);
  assert.match(source, /new TextEncoder\(\)\.encode\(raw\)\.length > 16384/);
});

test("organisation registration derives actor identity from verified Supabase session", () => {
  const auth = source.indexOf("auth.getUser(token)");
  const registration = source.indexOf('rpc("employer_register_organization"');
  assert.ok(auth >= 0 && registration > auth);
  assert.match(source, /p_actor_id: userId/);
  assert.doesNotMatch(source, /p_actor_id:\s*body\./);
});

test("contact writes require active tenant membership and an employer write role", () => {
  const membership = source.indexOf('from("employer_memberships")');
  const rpc = source.indexOf('rpc("employer_contact_save"');
  assert.ok(membership >= 0 && rpc > membership);
  assert.match(source, /eq\("membership_status", "active"\)/);
  assert.match(source, /\["owner", "admin", "recruiter"\]/);
  assert.match(source, /p_employer_id: employerId/);
  assert.match(source, /p_actor_id: userId/);
});

test("CRM mutations never expose service credentials or arbitrary table writes", () => {
  assert.match(source, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(source, /auth: \{ persistSession: false, autoRefreshToken: false \}/);
  assert.doesNotMatch(source, /from\(body\.(table|resource)/);
  assert.doesNotMatch(source, /rpc\(body\./);
});

test("employer invitations require server-side role checks and verified-email acceptance", () => {
  assert.match(source, /action === "invite_member"/);
  assert.match(source, /auth\.admin\.inviteUserByEmail/);
  assert.match(source, /rpc\("employer_invitation_start"/);
  assert.match(source, /rpc\("employer_invitation_finalize"/);
  assert.match(source, /action === "accept_invitation"/);
  assert.match(source, /rpc\("employer_invitation_accept"/);
  assert.match(source, /This invitation is invalid, expired, or does not match your verified email/);
});

test("invitation acceptance page never activates membership without the server action", async () => {
  const page = await readFile(new URL("../scripts/business-invite.js", import.meta.url), "utf8");
  assert.match(page, /detectSessionInUrl: true/);
  assert.match(page, /Authorization: "Bearer " \+ session\.access_token/);
  assert.match(page, /action: "accept_invitation"/);
  assert.doesNotMatch(page, /from\("employer_memberships"\)\.update/);
});

test("employer team listing is restricted to active owner and admin members", () => {
  assert.match(source, /params\.get\("view"\) === "team"/);
  assert.match(source, /\["owner", "admin"\]\.includes\(actorMembership\.member_role\)/);
  assert.match(source, /getUserById\(member\.user_id\)/);
  assert.match(source, /from\("employer_invitations"\)/);
});

test("employer team page uses authenticated API actions and never writes membership tables", async () => {
  const page = await readFile(new URL("../scripts/employer.js", import.meta.url), "utf8");
  assert.match(page, /Authorization: "Bearer " \+ session\.access_token/);
  assert.match(page, /action: "invite_member"/);
  assert.match(page, /action: "manage_membership"/);
  assert.doesNotMatch(page, /from\("employer_memberships"\)\.(insert|update|upsert)/);
});
test("invitation email validation rejects whitespace", () => {
  assert.match(source, /!\/\^\[\^\\s@\]\+@\[\^\\s@\]\+\\\.\[\^\\s@\]\+\$\//);
});

test("employer workspace supports organisation registration and scoped contact management", async () => {
  const page = await readFile(new URL("../scripts/employer.js", import.meta.url), "utf8");
  assert.match(page, /action: "register_organisation"/);
  assert.match(page, /action: "save_contact"/);
  assert.match(page, /contact_id:/);
  assert.match(page, /\?employer_id=/);
  assert.doesNotMatch(page, /from\("employer_contacts"\)\.(insert|update|upsert)/);
});
test("organisation registration and contact saves remain server-authorized", () => {
  assert.match(source, /rpc\("employer_register_organization"/);
  assert.match(source, /rpc\("employer_contact_save"/);
  assert.match(source, /You do not have permission to manage contacts/);
});

test("employer workspace displays linked jobs as read-only relationships", async () => {
  const page = await readFile(new URL("../scripts/employer.js", import.meta.url), "utf8");
  const markup = await readFile(new URL("../employer/index.html", import.meta.url), "utf8");
  assert.match(page, /data\.job_links \|\| \[\]/);
  assert.match(page, /relationship_status/);
  assert.match(page, /No jobs are linked to this organisation yet/);
  assert.match(markup, /id="employer-job-links"/);
  assert.doesNotMatch(page, /action: "publish_job"|action: "update_job"/);
});

test("linked jobs are scoped to the selected employer and expose no applicant data", () => {
  const linkQuery = source.slice(source.indexOf('from("employer_job_links")'), source.indexOf('if (contactsResult.error'));
  assert.match(linkQuery, /select\("id,job_id,relationship_status,created_at",\s*\{\s*count:\s*"exact"\s*\}\)/);
  assert.match(linkQuery, /eq\("employer_id", employerId\)/);
  assert.match(linkQuery, /count: "exact"/);
  assert.match(linkQuery, /range\(rawOffset, rawOffset \+ rawLimit - 1\)/);
  assert.match(source, /job_links_pagination:/);
  assert.doesNotMatch(linkQuery, /candidate_applications|applicant_email|cv_path|phone/);
  assert.match(source, /job_links: jobLinks/);
});

test("employer linked jobs pagination is bounded and navigable", async () => {
  const page = await readFile(new URL("../scripts/employer.js", import.meta.url), "utf8");
  const markup = await readFile(new URL("../employer/index.html", import.meta.url), "utf8");
  assert.match(page, /const jobLinksPageSize = 25/);
  assert.match(page, /loadOrganisation\(Math\.max\(0, page\.offset - page\.limit\)\)/);
  assert.match(page, /loadOrganisation\(page\.offset \+ page\.limit\)/);
  assert.match(page, /linked jobs/);
  assert.match(markup, /id="employer-job-links-pagination"/);
});
