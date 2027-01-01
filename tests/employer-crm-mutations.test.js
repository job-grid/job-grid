import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../supabase/migrations/20261231180000_employer_crm_atomic_mutations.sql", import.meta.url), "utf8");

test("organisation registration creates owner membership and audit atomically", () => {
  assert.match(sql, /FUNCTION public\.employer_register_organization/);
  assert.match(sql, /'owner', 'active'/);
  assert.match(sql, /employer_organisation_registered/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = ''/);
});

test("contact mutations enforce active organisation-scoped membership", () => {
  assert.match(sql, /FUNCTION public\.employer_contact_save/);
  assert.match(sql, /membership_status = 'active'/);
  assert.match(sql, /v_role NOT IN \('owner','admin','recruiter'\)/);
  assert.match(sql, /WHERE id = p_contact_id AND employer_id = p_employer_id/);
  assert.match(sql, /one-primary-contact invariant/);
  assert.match(sql, /AND is_primary = true/);
});

test("contact changes and audit records are committed in one database transaction", () => {
  assert.match(sql, /employer_contact_created/);
  assert.match(sql, /employer_contact_updated/);
  assert.match(sql, /INSERT INTO public\.audit_logs/);
  assert.match(sql, /BEGIN;[\s\S]*COMMIT;/);
});

test("mutation RPCs are executable only by trusted service role", () => {
  assert.match(sql, /FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /TO service_role/);
});
