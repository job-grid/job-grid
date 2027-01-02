# Atomic candidate-application audit: schema and security review

Date: 2027-01-02

## Scope

This review covers PR #111 and its new `public.staff_application_audited_mutation` RPC. No production data or schema was changed.

## Verified production schema

Read-only inspection of the Job-Grid production project confirmed:

- `candidate_applications`: UUID primary key; status check includes submitted, under_review, shortlisted, matched, referred, interview, placed, rejected and withdrawn; `updated_at` is present.
- `candidate_application_notes`: UUID primary key; `application_id` references candidate_applications; `author_id` references auth.users; note length is 1–5000.
- `staff_roles`: `user_id`, `role`, `granted_by`, `created_at`; role values include system_admin, source_admin, collector, reviewer, publisher and auditor.
- `audit_logs`: `actor_id`, `action`, `entity_type`, `entity_id`, `details`, `created_at`; details must be a JSON object.
- All four tables have RLS enabled. The new RPC uses SECURITY DEFINER, an empty search_path, fully qualified relation names, and grants execution only to service_role.

## Additional audit detail

Status changes lock the application row with `SELECT ... FOR UPDATE` before updating it. The audit details record both `previous_status` and the new `status`. Both mutation and audit insert remain inside the same PostgreSQL transaction.

## Migration provenance investigation

The current `main` migration tree does not contain authoritative creation migrations for `public.staff_roles` or `public.audit_logs`.

The read-only Supabase migration ledger for production project `tnrdovdhlwitjzecduxa` returned nine entries. The relevant record is:

- Version: `20261016151919`
- Name: `add_candidate_staff_access_audit`

The ledger exposes the version and name only; it does not provide the original SQL body or checksum. Therefore this record is a useful recovery lead, not proof of the exact DDL or of which tables/functions/policies it created.

The original candidate-application PR #58 was inspected. Its complete changed-file list contains `20261016150000_add_private_candidate_applications.sql`; that migration creates only `candidate_applications` and `candidate_application_notes`. It does not create `staff_roles` or `audit_logs`. The staff Edge Function in the current `main` branch references both relations, but references are not schema provenance.

GitHub commit searches for the exact terms `staff_roles` and `audit_logs` returned no matching commits in this repository. Branch-name searches surfaced the later audit-related branches, but did not reveal a source migration. The expected path `supabase/migrations/20261016151919_add_candidate_staff_access_audit.sql` was not found on `main` or the inspected staff/audit branches. These searches are supporting negative evidence only; they do not prove that no original DDL exists in unindexed refs, deleted branches, old artifacts, or external records.

## Test limitations and release gate

The isolated PR test fixture creates synthetic versions of the prerequisite tables. The PostgreSQL 17 test proves the RPC's transaction rollback, successful writes and role checks against that fixture; it does not prove that a clean database can build the complete schema from checked-in migrations.

Do not merge PR #111 or apply its migration to production until the authoritative prerequisite DDL is recovered and reconciled, or a separately reviewed canonical baseline is established. Do not reconstruct the missing DDL from production inspection alone.

## CI and safety

- Latest verified Phase 0 CI run for code commit `c4596666832e106d2ab9af1749f318d2d5d37014`: all jobs passed, including application validation, isolated PostgreSQL certification, atomic candidate audit certification, migration validation, repository integrity, dependency scanning and secret scanning.
- Phase 4C tooling validation and backup executor validation for the same code commit also passed.
- The latest follow-up commit changes documentation only; no new CI run was returned for that commit at the time of this review.
- Production inspection was read-only.
- No production migration, Edge Function deployment, secret, Cloudflare setting or production deployment was changed.
- PR #111 remains draft and unmerged.
