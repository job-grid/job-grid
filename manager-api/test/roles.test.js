import test from "node:test";
import assert from "node:assert/strict";
import { loadTrustedStaffRoles, authorizeStaffCapability } from "../src/roles.js";

test("loads only approved roles for the verified subject", async () => {
  let requested;
  const store = { findRolesForUser: async userId => {
    requested = userId;
    return [{ role: "reviewer" }, { role: "auditor" }, { role: "reviewer" }];
  }};
  const roles = await loadTrustedStaffRoles("verified-user-1", store);
  assert.equal(requested, "verified-user-1");
  assert.deepEqual(roles, ["reviewer", "auditor"]);
});
test("empty, malformed and unknown role records fail closed", async () => {
  for (const rows of [[], null, [{ role: "admin" }], [{ role: "reviewer" }, { role: "unknown" }], [{}]]) {
    assert.deepEqual(await loadTrustedStaffRoles("verified-user", { findRolesForUser: async () => rows }), []);
  }
});
test("known roles for separate workflows do not block valid Manager roles", async () => {
  const roles = await loadTrustedStaffRoles("verified-user", { findRolesForUser: async () => [
    { role: "source_admin" }, { role: "reviewer" }, { role: "collector" }
  ] });
  assert.deepEqual(roles, ["reviewer"]);
  const denied = await authorizeStaffCapability({ sub: "verified-user" }, "applications:read", {
    findRolesForUser: async () => [{ role: "source_admin" }, { role: "collector" }]
  });
  assert.deepEqual(denied, { allowed: false, roles: [] });
});
test("database errors and missing adapters fail closed", async () => {
  assert.deepEqual(await loadTrustedStaffRoles("verified-user", { findRolesForUser: async () => { throw new Error("db unavailable"); } }), []);
  assert.deepEqual(await loadTrustedStaffRoles("verified-user", null), []);
  assert.deepEqual(await loadTrustedStaffRoles("", { findRolesForUser: async () => [{ role: "system_admin" }] }), []);
});
test("authorization uses database roles, not token metadata or supplied roles", async () => {
  const principal = { sub: "verified-user", claims: { app_metadata: { role: "system_admin" }, user_metadata: { role: "system_admin" } }, roles: ["system_admin"] };
  const denied = await authorizeStaffCapability(principal, "team:manage", { findRolesForUser: async () => [{ role: "reviewer" }] });
  assert.deepEqual(denied, { allowed: false, roles: ["reviewer"] });
  const allowed = await authorizeStaffCapability(principal, "applications:read", { findRolesForUser: async id => {
    assert.equal(id, "verified-user"); return [{ role: "reviewer" }];
  }});
  assert.deepEqual(allowed, { allowed: true, roles: ["reviewer"] });
});
test("auditors remain read-only and publisher cannot manage team", async () => {
  const auditor = { sub: "audit-user" };
  const store = { findRolesForUser: async () => [{ role: "auditor" }] };
  assert.equal((await authorizeStaffCapability(auditor, "applications:read", store)).allowed, true);
  assert.equal((await authorizeStaffCapability(auditor, "applications:update", store)).allowed, false);
  const publisher = { sub: "publisher-user" };
  assert.equal((await authorizeStaffCapability(publisher, "team:manage", { findRolesForUser: async () => [{ role: "publisher" }] })).allowed, false);
});

test("known non-Manager roles never add capabilities to a mixed role set", async () => {
  const store = { findRolesForUser: async () => [
    { role: "source_admin" }, { role: "reviewer" }, { role: "collector" }
  ] };
  const principal = { sub: "mixed-role-user", claims: { role: "system_admin" } };
  assert.equal((await authorizeStaffCapability(principal, "applications:read", store)).allowed, true);
  assert.equal((await authorizeStaffCapability(principal, "team:manage", store)).allowed, false);
  assert.equal((await authorizeStaffCapability(principal, "jobs:publish", store)).allowed, false);
});
