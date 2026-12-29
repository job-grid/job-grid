import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../../supabase/migrations/20261229000100_atomic_staff_application_audit.sql", import.meta.url), "utf8");

test("status RPC writes status and audit in one transaction scope", () => {
  const body = sql.split("create or replace function public.manager_staff_application_set_status")[1]
    .split("create or replace function public.manager_staff_application_add_note")[0];
  assert.match(body, /security definer/i);
  assert.match(body, /set search_path = ''/i);
  assert.match(body, /sr\.role in \('reviewer', 'publisher', 'system_admin'\)/i);
  assert.match(body, /update public\.candidate_applications/i);
  assert.match(body, /insert into public\.audit_logs/i);
  assert.match(body, /application_not_found/i);
});

test("note RPC inserts note and audit together with reviewer-only authorization", () => {
  const body = sql.split("create or replace function public.manager_staff_application_add_note")[1];
  assert.match(body, /security definer/i);
  assert.match(body, /set search_path = ''/i);
  assert.match(body, /sr\.role in \('reviewer', 'system_admin'\)/i);
  assert.match(body, /insert into public\.candidate_application_notes/i);
  assert.match(body, /insert into public\.audit_logs/i);
  assert.match(body, /invalid_internal_note/i);
});

test("both RPCs are unavailable to public roles and executable only by service_role", () => {
  assert.equal((sql.match(/revoke all on function/g) || []).length, 2);
  assert.equal((sql.match(/from public, anon, authenticated/g) || []).length, 2);
  assert.equal((sql.match(/to service_role/g) || []).length, 2);
});

test("status RPC validates the complete existing production status vocabulary", () => {
  for (const status of ["submitted", "under_review", "shortlisted", "matched", "referred", "interview", "placed", "rejected", "withdrawn"]) {
    assert.match(sql, new RegExp("'" + status + "'"));
  }
});
