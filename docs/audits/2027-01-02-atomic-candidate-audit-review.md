# Atomic candidate-application audit: schema and security review

Date: 2027-01-02

## Scope

This review covers PR #111 and its new `public.staff_application_audited_mutation` RPC. All production inspection was read-only. The recovered migration was committed to GitHub only; it was not applied to production.

## Verified production schema

Read-only inspection of the Job-Grid production project confirmed:

- `candidate_applications`: UUID primary key; status check includes submitted, under_review, shortlisted, matched, referred, interview, placed, rejected and withdrawn; `updated_at` is present.
- `candidate_application_notes`: UUID primary key; `application_id` references candidate_applications; `author_id` references auth.users; note length is 1–5000.
- `staff_roles`: `user_id`, `role`, `granted_by`, `created_at`; role values include system_admin, source_admin, collector, reviewer, publisher and auditor.
- `audit_logs`: `actor_id`, `action`, `entity_type`, `entity_id`, `details`, `created_at`; details must be a JSON object.
- All four tables have RLS enabled. The new RPC uses SECURITY DEFINER, an empty search_path, fully qualified relation names, and grants execution only to service_role.

## Additional audit detail

Status changes lock the application row with `SELECT ... FOR UPDATE` before updating it. The audit details record both `previous_status` and the new `status`. Both mutation and audit insert remain inside the same PostgreSQL transaction.

## Migration provenance: original DDL recovered

The production migration ledger for project `tnrdovdhlwitjzecduxa` contains nine records. The missing migration is recorded as:

- Version: `20261016151919`
- Name: `add_candidate_staff_access_audit`

The migration ledger's `supabase_migrations.schema_migrations` table includes a `statements` array. A read-only query retrieved the original recorded statement for this version. It creates:

- `public.staff_roles` with the six allowed role values, auth-user foreign keys, and composite primary key.
- `public.audit_logs` with actor/action/entity/details fields and JSON-object validation.
- The two original audit indexes.
- RLS enablement on both tables.
- Revocation of all table privileges from PUBLIC, anon and authenticated.

The exact recorded DDL has been restored to the PR branch as:

`supabase/migrations/20261016151919_add_candidate_staff_access_audit.sql`

The file retains the recorded DDL and adds only provenance comments. It has not been applied to production.

The original candidate-application PR #58 was also inspected. Its migration creates only `candidate_applications` and `candidate_application_notes`, confirming that the separately recorded migration above is the missing prerequisite.

## Test and reconciliation gates

The isolated PR test fixture currently creates synthetic prerequisite tables. The new restored migration should now be exercised as part of the real checked-in migration chain on a disposable PostgreSQL 17 database. The existing atomic RPC certification should also be retained.

Before merge, verify:

1. The full migration chain applies cleanly from an empty disposable PostgreSQL 17 database, including the recovered migration in timestamp order.
2. The atomic candidate-audit certification still passes.
3. The recovered DDL is consistent with the production migration ledger and the inspected production table definitions.
4. No migration attempts to recreate or alter existing production tables as part of this recovery.

Do not apply the recovered migration to production: those tables already exist there. Do not merge PR #111 until the updated migration-chain CI results and the remaining PR review gates are satisfactory.

## CI and safety

- Code commit `c4596666832e106d2ab9af1749f318d2d5d37014` passed Phase 0 CI, including application validation, isolated PostgreSQL certification, atomic candidate audit certification, migration validation, repository integrity, dependency scanning and secret scanning.
- Phase 4C tooling validation and backup executor validation for that code commit also passed.
- The recovered migration commit is `2be371dcf9f43405261773621903c5abf8a8584b`. No CI run was returned for that commit at the time of this review.
- Production inspection was read-only. No production migration, Edge Function deployment, secret, Cloudflare setting or production deployment was changed.
- PR #111 remains draft and unmerged.
