# Candidate application workflow hardening

## Scope and dependency

This work is a follow-on to PR #111 and must retain its atomic mutation-and-audit guarantees. It is not independently releasable until PR #111 is reviewed and merged, or the dependency is deliberately rebased and revalidated.

## Confirmed issues

1. The public submission endpoint checks the last-hour application count before upload and insert. Concurrent requests can pass the same count check, so this is not an atomic rate limit.
2. The staff status RPC locks the application row and records the previous status, but it does not compare that status with the value the staff member last viewed. A stale staff screen can therefore overwrite a newer decision after waiting for the lock.
3. The staff GET endpoint returns only the newest 100 applications and has no cursor pagination. It correctly removes the private CV storage path before responding.
4. CV access audit is fail-closed at the Edge Function level, but signed URL creation and audit insertion are separate operations. If audit insertion fails, the URL is not returned; the generated URL may nevertheless exist briefly and expire after 60 seconds.

## Required design safeguards

### Duplicate submission / rate limiting
- Do not add a unique constraint on email: one candidate may legitimately apply to multiple jobs.
- Introduce a client-generated idempotency key scoped to a single submission attempt, validated for format and length.
- Enforce idempotency atomically in PostgreSQL, with a unique key and a defined retention policy. Repeated requests with the same key must return the original outcome without creating another application or CV object.
- Keep a separate atomic rate-limit guard for repeated submissions by email; do not rely on a count-then-insert sequence.
- Ensure abandoned uploads are cleaned up and that a retry cannot attach one candidate's CV to another submission.

### Concurrent staff status changes
- Extend the atomic RPC with an expected-current-status argument.
- Under the existing row lock, compare the stored status with the expected status before mutation.
- Return a structured conflict result (not a generic service failure) when the expected status is stale; do not write an audit row for a rejected stale update.
- Keep authorization checks inside the SECURITY DEFINER function and preserve service_role-only EXECUTE grants.
- Update all callers and tests together. Do not silently default the expected status for status mutations.

### Staff retrieval
- Add bounded cursor pagination ordered by (submitted_at DESC, id DESC), with a stable cursor and strict maximum page size.
- Continue stripping cv_storage_path and return only has_cv.
- Keep role checks and no-store response headers.
- Do not expose candidate PII through public routes or browser-direct database access.

### Audit and validation
- Status and note mutation plus audit insertion must remain one database transaction.
- Test stale-status conflicts, concurrent updates, role boundaries, rollback on audit failure, duplicate idempotency retries, parallel rate-limit attempts, pagination boundaries and CV-path redaction in isolated PostgreSQL / Edge Function tests.
- Re-run the complete CI suite on the final branch head.

## Release boundaries

- This plan and all subsequent changes are PR-only.
- Do not apply migrations to production, deploy Edge Functions, alter production secrets, merge, or deploy without separate explicit approval.
