import test from "node:test";
import assert from "node:assert/strict";
import {
  MANAGER_ROUTE_POLICIES,
  findManagerRoutePolicy,
  isManagerRouteImplemented
} from "../src/route-policy.js";

test("route policy entries are immutable and use server-owned capabilities", () => {
  assert.ok(Object.isFrozen(MANAGER_ROUTE_POLICIES));
  for (const policy of MANAGER_ROUTE_POLICIES) {
    assert.ok(Object.isFrozen(policy));
    assert.equal(typeof policy.method, "string");
    assert.equal(typeof policy.path, "string");
    assert.equal(typeof policy.capability, "string");
    assert.ok(["implemented", "planned"].includes(policy.state));
  }
});

test("known application routes map to narrow capabilities", () => {
  assert.equal(findManagerRoutePolicy("GET", "/api/applications")?.capability, "applications:read");
  assert.equal(findManagerRoutePolicy("POST", "/api/applications/abc-123/status")?.capability, "applications:update");
  assert.equal(findManagerRoutePolicy("POST", "/api/applications/abc-123/notes")?.capability, "applications:notes:write");
  assert.equal(findManagerRoutePolicy("POST", "/api/applications/abc-123/cv-link")?.capability, "applications:cv:read");
});

test("vacancy actions retain separate draft, verify, publish and close capabilities", () => {
  assert.equal(findManagerRoutePolicy("POST", "/api/jobs/drafts")?.capability, "jobs:drafts:write");
  assert.equal(findManagerRoutePolicy("PATCH", "/api/jobs/abc/draft")?.capability, "jobs:drafts:write");
  assert.equal(findManagerRoutePolicy("POST", "/api/jobs/abc/source-verification")?.capability, "sources:verify");
  assert.equal(findManagerRoutePolicy("POST", "/api/jobs/abc/publish")?.capability, "jobs:publish");
  assert.equal(findManagerRoutePolicy("POST", "/api/jobs/abc/close")?.capability, "jobs:close");
});

test("route matching requires exact method and complete path segments", () => {
  assert.equal(findManagerRoutePolicy("DELETE", "/api/applications/abc/status"), null);
  assert.equal(findManagerRoutePolicy("POST", "/api/applications/abc/status/extra"), null);
  assert.equal(findManagerRoutePolicy("POST", "/api/applications/abc%2Fdef/status")?.capability, "applications:update");
  assert.equal(findManagerRoutePolicy("GET", "/api/team/other"), null);
  assert.equal(findManagerRoutePolicy("GET", "/api/unknown"), null);
  assert.equal(findManagerRoutePolicy(null, "/api/applications"), null);
});

test("planned routes are not marked as implemented", () => {
  assert.equal(isManagerRouteImplemented("GET", "/api/staff/session"), true);
  assert.equal(isManagerRouteImplemented("GET", "/api/applications"), false);
  assert.equal(isManagerRouteImplemented("POST", "/api/jobs/abc/publish"), false);
});
