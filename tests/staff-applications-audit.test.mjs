import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(
  new URL("../supabase/functions/staff-applications/index.ts", import.meta.url),
  "utf8",
);

test("staff authorization accepts a standard Bearer token header", () => {
  assert.match(source, /authorization\.match\(\/\^Bearer\\s\+\(\.\+\)\$\/i\)/);
});

test("CV access fails closed when secure-link or audit operations throw", () => {
  const cvRoute = source.split('if (action === "cv") {')[1]?.split("const validStatuses")[0] ?? "";
  assert.match(cvRoute, /try\s*\{/);
  assert.match(cvRoute, /createSignedUrl/);
  assert.match(cvRoute, /from\("audit_logs"\)\.insert/);
  assert.match(cvRoute, /catch\s*\{/);
  assert.match(cvRoute, /Secure CV access could not be completed and audited/);
  assert.match(cvRoute, /return json\(200, \{ url: data\.signedUrl \}\)/);
});

test("status changes use the atomic database mutation RPC", () => {
  const statusRoute = source.split('if (action === "status") {')[1]?.split('if (action === "note") {')[0] ?? "";
  assert.match(statusRoute, /admin\.rpc\("staff_application_audited_mutation"/);
  assert.match(statusRoute, /p_actor_id: userId/);
  assert.match(statusRoute, /p_application_id: id/);
  assert.match(statusRoute, /p_action: "status"/);
  assert.match(statusRoute, /p_expected_status: expectedStatus/);
  assert.match(statusRoute, /return json\(409,/);
  assert.match(statusRoute, /conflict: true/);
  assert.doesNotMatch(statusRoute, /\.update\(/);
  assert.doesNotMatch(statusRoute, /from\("audit_logs"\)/);
});

test("internal notes use the atomic database mutation RPC", () => {
  const noteRoute = source.split('if (action === "note") {')[1]?.split('return json(422, { error: "Unsupported action." })')[0] ?? "";
  assert.match(noteRoute, /admin\.rpc\("staff_application_audited_mutation"/);
  assert.match(noteRoute, /p_action: "note"/);
  assert.match(noteRoute, /p_note: note/);
  assert.doesNotMatch(noteRoute, /from\("candidate_application_notes"\)/);
  assert.doesNotMatch(noteRoute, /from\("audit_logs"\)/);
});

test("status and note RPC failures return controlled errors", () => {
  const statusRoute = source.split('if (action === "status") {')[1]?.split('if (action === "note") {')[0] ?? "";
  const noteRoute = source.split('if (action === "note") {')[1]?.split('return json(422, { error: "Unsupported action." })')[0] ?? "";
  assert.match(statusRoute, /if \(error\)/);
  assert.match(statusRoute, /if \(!data\?\.ok\)/);
  assert.match(noteRoute, /if \(error \|\| !data\?\.ok\)/);
});

test("staff status updates require the status originally displayed by the UI", async () => {
  const ui = await readFile(new URL("../scripts/staff.js", import.meta.url), "utf8");
  assert.match(ui, /data-status="\$\{esc\(app\.status\)\}"/);
  assert.match(ui, /expected_status:expectedStatus/);
  assert.match(ui, /card\.dataset\.status = nextStatus/);
});
