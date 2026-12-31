import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../supabase/migrations/20261231170000_create_private_employer_crm.sql", import.meta.url), "utf8");

test("employer CRM keeps organisations, memberships, contacts and job links separate", () => {
  for (const table of ["employer_organizations", "employer_memberships", "employer_contacts", "employer_job_links"]) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${table}`), `missing ${table}`);
  }
  assert.ok(sql.includes("UNIQUE (employer_id, user_id)"));
  assert.ok(sql.includes("UNIQUE (employer_id, job_id)"));
});

test("employer membership roles are organisation-scoped and cannot grant staff roles", () => {
  assert.ok(sql.includes("('owner','admin','recruiter','viewer')"));
  assert.ok(sql.includes("Membership never grants Job-Grid staff privileges."));
  assert.ok(!sql.includes("INSERT INTO public.staff_roles"));
});

test("all employer CRM tables have RLS enabled and browser access revoked", () => {
  for (const table of ["employer_organizations", "employer_memberships", "employer_contacts", "employer_job_links"]) {
    assert.ok(sql.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`), `RLS missing for ${table}`);
    assert.ok(sql.includes(`REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon, authenticated`), `browser revoke missing for ${table}`);
    assert.ok(sql.includes(`GRANT ALL ON TABLE public.${table} TO service_role`), `service role grant missing for ${table}`);
  }
});

test("CRM migration does not alter existing jobs, submissions or candidate records", () => {
  assert.ok(!/ALTER TABLE public\.(jobs|job_submissions|candidate_applications)/.test(sql));
  assert.ok(!/DROP TABLE|TRUNCATE|DELETE FROM/.test(sql));
});
