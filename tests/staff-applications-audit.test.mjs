import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(
  new URL("../supabase/functions/staff-applications/index.ts", import.meta.url),
  "utf8",
);

test("candidate status changes check audit insert failures", () => {
  assert.match(
    source,
    /action: "candidate_application_status_changed"[\s\S]*?if \(auditError\)[\s\S]*?Application status was updated, but its audit record failed/,
  );
});

test("internal note creation checks audit insert failures", () => {
  assert.match(
    source,
    /action: "candidate_internal_note_added"[\s\S]*?if \(auditError\)[\s\S]*?Internal note was saved, but its audit record failed/,
  );
});

test("audit failure responses warn staff not to repeat completed actions", () => {
  const messages = [
    "Application status was updated, but its audit record failed. Do not retry; contact an administrator.",
    "Internal note was saved, but its audit record failed. Do not retry; contact an administrator.",
  ];
  for (const message of messages) assert.ok(source.includes(message));
});
