import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../supabase/migrations/20261231190000_employer_membership_management.sql", import.meta.url), "utf8");
const api = await readFile(new URL("../supabase/functions/business-manager/index.ts", import.meta.url), "utf8");

test("membership management RPC is service-role-only and runs as a locked transaction", () => {
  assert.match(sql, /FUNCTION public\.employer_membership_manage/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /SET search_path = ''/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /TO service_role/);
});

test("only active organisation owners and admins may manage memberships", () => {
  assert.match(sql, /membership_status = 'active'/);
  assert.match(sql, /v_actor_role NOT IN \('owner', 'admin'\)/);
  assert.match(sql, /Only an owner can change owner or admin roles/);
});

test("last active owner cannot be suspended or revoked", () => {
  assert.match(sql, /An organisation must retain at least one active owner/);
  assert.match(sql, /v_owner_count < 1/);
  assert.match(sql, /v_old_role = 'owner'.*p_member_role <> 'owner'/s);
});

test("membership changes are audited in the same transaction without member PII", () => {
  assert.match(sql, /INSERT INTO public\.audit_logs/);
  assert.match(sql, /employer_membership_.*p_operation/);
  assert.match(sql, /'old_role'/);
  assert.match(sql, /'new_status'/);
  assert.doesNotMatch(sql, /email|phone|contact_name/i);
});

test("Edge Function exposes only validated membership management operations", () => {
  assert.match(api, /action === "manage_membership"/);
  assert.match(api, /\["set_role", "set_status"\]/);
  assert.match(api, /rpc\("employer_membership_manage"/);
  assert.match(api, /p_actor_id: userId/);
  assert.doesNotMatch(api, /p_actor_id:\s*body\./);
});
