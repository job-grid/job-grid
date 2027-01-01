import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../supabase/migrations/20270101090000_employer_team_invitations.sql", import.meta.url), "utf8");
const api = await readFile(new URL("../supabase/functions/business-manager/index.ts", import.meta.url), "utf8");
const page = await readFile(new URL("../scripts/business-invite.js", import.meta.url), "utf8");

test("invitation records are private and expire after seven days", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.employer_invitations/);
  assert.match(migration, /DEFAULT \(now\(\) \+ interval '7 days'\)/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.employer_invitations FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT ALL ON TABLE public\.employer_invitations TO service_role/);
});

test("only active organisation owners and admins can invite, and admins cannot escalate roles", () => {
  assert.match(migration, /membership_status = 'active'/);
  assert.match(migration, /v_actor_role NOT IN \('owner','admin'\)/);
  assert.match(migration, /v_actor_role <> 'owner' AND p_role IN \('owner','admin'\)/);
});

test("membership is created as invited and cannot activate until verified email acceptance", () => {
  assert.match(migration, /VALUES \(v_inv\.employer_id,p_invited_user_id,v_inv\.invited_role,'invited',v_inv\.invited_by\)/);
  assert.match(migration, /email_confirmed_at/);
  assert.match(migration, /v_inv\.invited_user_id <> p_actor_id/);
  assert.match(migration, /v_inv\.email <> v_email/);
  assert.match(migration, /v_inv\.expires_at <= now\(\)/);
  assert.match(migration, /SET membership_status = 'active'/);
});

test("browser invitation actions use a verified session and do not write membership tables directly", () => {
  assert.match(api, /auth\.admin\.inviteUserByEmail/);
  assert.match(api, /rpc\("employer_invitation_finalize"/);
  assert.match(api, /rpc\("employer_invitation_accept"/);
  assert.match(page, /Authorization: "Bearer " \+ session\.access_token/);
  assert.match(page, /action: "accept_invitation"/);
  assert.doesNotMatch(page, /\.from\(["']employer_memberships["']\)\.update/);
});

test("invitation RPCs are service-role only", () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.employer_invitation_start/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.employer_invitation_accept/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.employer_invitation_start.*TO service_role/s);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.employer_invitation_accept.*TO service_role/s);
});
