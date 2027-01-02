import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runAuditedMutation } from "../supabase/functions/_shared/audited-mutation.mjs";

const source = await readFile(
  new URL("../supabase/functions/staff-applications/index.ts", import.meta.url),
  "utf8",
);

test("status and note routes both use the audited mutation helper", () => {
  assert.match(source, /action === "status"[\\s\\S]*?runAuditedMutation/);
  assert.match(source, /action === "note"[\\s\\S]*?runAuditedMutation/);
});

test("status route verifies a matching application row before auditing", () => {
  const statusRoute = source.split('if (action === "status") {')[1]?.split('if (action === "note") {')[0] ?? "";
  assert.match(statusRoute, /\\.select\\("id"\\)/);
  assert.match(statusRoute, /\\.maybeSingle\\(\\)/);
  assert.match(statusRoute, /!data \\? new Error\\("Application not found\\."/);
});

test("note route verifies the inserted note before writing its audit record", () => {
  const noteRoute = source.split('if (action === "note") {')[1] ?? "";
  assert.match(noteRoute, /\\.insert\\(\\{ application_id: id, author_id: userId, note \\}\\)/);
  assert.match(noteRoute, /\\.select\\("id"\\)/);
  assert.match(noteRoute, /\\.maybeSingle\\(\\)/);
  assert.match(noteRoute, /!data \\? new Error\\("Application note was not created\\."/);
});

test("successful mutation is followed by audit write and succeeds", async () => {
  const calls = [];
  const result = await runAuditedMutation({
    mutate: async () => { calls.push("mutation"); return { error: null }; },
    writeAudit: async () => { calls.push("audit"); return { error: null }; },
  });

  assert.deepEqual(calls, ["mutation", "audit"]);
  assert.deepEqual(result, { stage: "success" });
});

test("mutation failure prevents the audit write", async () => {
  const calls = [];
  const failure = new Error("mutation unavailable");
  const result = await runAuditedMutation({
    mutate: async () => { calls.push("mutation"); return { error: failure }; },
    writeAudit: async () => { calls.push("audit"); return { error: null }; },
  });

  assert.deepEqual(calls, ["mutation"]);
  assert.equal(result.stage, "mutation_failed");
  assert.equal(result.error, failure);
});

test("audit failure is reported only after the mutation succeeds", async () => {
  const calls = [];
  const failure = new Error("audit unavailable");
  const result = await runAuditedMutation({
    mutate: async () => { calls.push("mutation"); return { error: null }; },
    writeAudit: async () => { calls.push("audit"); return { error: failure }; },
  });

  assert.deepEqual(calls, ["mutation", "audit"]);
  assert.equal(result.stage, "audit_failed");
  assert.equal(result.error, failure);
});

test("thrown mutation errors are classified and do not trigger audit", async () => {
  const failure = new Error("mutation transport failed");
  let auditCalled = false;
  const result = await runAuditedMutation({
    mutate: async () => { throw failure; },
    writeAudit: async () => { auditCalled = true; return { error: null }; },
  });

  assert.equal(result.stage, "mutation_failed");
  assert.equal(result.error, failure);
  assert.equal(auditCalled, false);
});

test("thrown audit errors are classified as audit failures", async () => {
  const failure = new Error("audit transport failed");
  const result = await runAuditedMutation({
    mutate: async () => ({ error: null }),
    writeAudit: async () => { throw failure; },
  });

  assert.equal(result.stage, "audit_failed");
  assert.equal(result.error, failure);
});
