# Candidate CV orphan reconciliation design

## Purpose

The public application Worker uploads a CV before inserting the matching
`candidate_applications` row. If the insert fails explicitly, the request
attempts to remove the uploaded object. If the insert outcome is ambiguous
(for example, the database request times out after the server may have
committed), the Worker deliberately keeps the object. This prevents a valid
application from being left without its CV, but can leave an orphan.

This document defines a conservative reconciliation process. It is a design
and implementation gate, not an active cleanup job.

## Safety rules

- Never delete an object during the public submission request after an
  ambiguous database result.
- Never delete based only on object age, filename, date prefix, or a missing
  application response.
- Never delete if the database lookup fails, times out, returns malformed
  data, or cannot prove the full candidate set was checked.
- Never accept a bucket name, storage path, prefix, or deletion target from a
  browser request.
- Never enumerate or download CV contents for reconciliation.
- Do not log applicant names, emails, phone numbers, CV contents, signed URLs,
  API keys, or full storage paths.
- Reconciliation must use the exact Job-Grid Supabase project and private
  `candidate-cvs` bucket. Do not reuse another project's credentials.
- No production cleanup until separately approved and first proven in an
  isolated environment with synthetic objects.

## Proposed execution model

Use a separately invoked, server-only scheduled Worker task or operator-only
maintenance command. It must not be exposed as a public HTTP route. It must
use the same server-only Supabase secret binding as the Manager Worker, with
least-privilege credentials if Supabase supports a narrower role for these
operations.

The first release must be dry-run only. Deletion mode requires a separate
explicit enablement after review. Do not add a browser-accessible cleanup
button.

## Candidate discovery

1. List objects in the private `candidate-cvs` bucket using the Storage
   list API, recursively covering the date-based prefixes used by the
   submission service (`YYYY-MM-DD/`).
2. Page through every result. A partial page, pagination error, unexpected
   response shape, or maximum-scan limit means the run is incomplete and
   cannot delete anything from the affected scope.
3. Consider only objects older than a conservative grace period of at least
   seven full days. Use the object creation timestamp from Storage metadata,
   not the date encoded in its name.
4. Accept only paths matching the service's generated form:
   `YYYY-MM-DD/<uuid>.(pdf|doc|docx)`.
   Unexpected paths are reported for manual review and never auto-deleted.
5. Do not fetch object bytes or metadata that exposes applicant content.

## Reference check

For each eligible object, query the authoritative
`candidate_applications.cv_storage_path` column for an exact path match.

- If one or more application rows reference the path, classify it as
  referenced and preserve it.
- If the query errors, times out, is truncated, or returns an invalid shape,
  classify it as indeterminate and preserve it.
- Only a successful exact-match query returning zero rows may classify the
  object as a possible orphan.
- The lookup must not rely on a partial application list, a 100-row page, or
  the Manager UI pagination. It must be an exact server-side database filter
  against the full table.
- Before deletion, repeat the exact-match query immediately. If any row now
  references the path, preserve it.

## Two-phase deletion control

### Phase A: dry-run report

Produce counts only:
- objects scanned
- objects skipped as too new
- referenced objects
- possible orphans
- indeterminate objects
- malformed/unexpected paths
- scan completeness

Do not put paths, applicant details, or CV contents in logs. If an operator
needs to inspect one candidate, expose only a short opaque run-local identifier
that can be resolved through a restricted, audited process.

### Phase B: guarded deletion

Deletion is permitted only when all of the following are true:

1. The complete scan succeeded.
2. The object is older than the grace period.
3. The path matches the strict generated-path pattern.
4. The first exact database check returned zero references.
5. A second exact database check immediately before deletion also returns
   zero references.
6. The object is still present and its creation metadata has not changed.
7. The operator has explicitly enabled deletion for that run.

Delete only that exact object path. Do not use broad prefix deletion. If the
Storage delete call has an ambiguous outcome, do not retry blindly; verify
object existence on a later run.

## Race and retry handling

The submission process can upload a CV before the application row is created.
The seven-day grace period makes a slow or delayed insertion unlikely to race
with cleanup, but does not by itself prove safety. The repeated exact database
check is mandatory. A future stronger design may add a dedicated upload
intent/claim table and a transactional finalization RPC, but that requires
separate schema review and approval; do not add it to the live database as
part of this migration.

## Audit and observability

Record a run ID, start/end time, code version, dry-run/deletion mode, scan
completeness, aggregate counts, and non-sensitive error categories. Restrict
access to run reports. Do not log full object paths or database response
bodies. Deletion mode should produce an auditable event for each opaque
candidate identifier, without applicant PII.

## Tests required before implementation

Use synthetic objects and a disposable database/bucket only:

- old unreferenced object is a dry-run orphan candidate
- referenced object is preserved
- object younger than grace period is skipped
- malformed object path is preserved
- database timeout/error preserves object
- partial Storage pagination prevents deletion
- exact match on a later page is found and preserved
- second reference check catches an application inserted after discovery
- object changed/disappeared between checks is not blindly deleted
- ambiguous delete result is not blindly retried
- dry-run mode never calls delete
- deletion mode deletes only the exact verified path
- logs contain no full paths, applicant PII, CV bytes, or secrets

## Current status

Design only. No scheduled task, cleanup route, deletion code, secret, storage
listing, applicant query, or production deletion has been created or run.
The existing public submission service remains unchanged.
