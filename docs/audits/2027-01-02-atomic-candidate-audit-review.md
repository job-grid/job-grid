# Atomic candidate-application audit: schema and security review

Date: 2027-01-02

## Scope

This review covers PR #111 and its new `public.staff_application_audited_mutation` RPC. All production inspection was read-only. The original production migration DDL was recovered and archived in GitHub; it was not applied to production.

## Verified production schema

Read-only inspection of the Job-Grid production project confirmed:

- `candidate_applications`: UUID primary key; status check includes submitted, under_review, shortlisted, matched, referred, interview, placed, rejected and withdrawn; `updated_at` is present.
- `candidate_application_notes`: UUID primary key; `application_id` references candidate_applications; `author_id` references auth.users; note length is 1–5000.
- `staff_roles`: `user_id`, `role`, `granted_by`, `created_at`; role values include system_admin, source_admin, collector, reviewer, publisher and auditor.
- `audit_logs`: `actor_id`, `action`, `entity_type`, `entity_id`, `details`, `created_at`; details must be a JSON object.
- All four tables have RLS enabled. The new RPC uses SECURITY DEFINER, an empty search_path, fully qualified relation names, and grants execution only to service_role.

## Additional audit detail

Status changes lock the application row with `SELECT ... FOR UPDATE` before updating it. The audit details record both `previous_status` and the new `status`. Both mutation and audit insert remain inside the same PostgreSQL transaction.

## Migration provenance and repository reconciliation

The production migration ledger for project `tnrdovdhlwitjzecduxa` records the original table-creation migration as:

- Version: `20261016151919`
- Name: `add_candidate_staff_access_audit`

A read-only query of `supabase_migrations.schema_migrations.statements` recovered its original SQL. The recorded statement creates `staff_roles`, `audit_logs`, the two audit indexes, enables RLS on both tables, and revokes table privileges from PUBLIC, anon and authenticated.

The recovered production statement is preserved as historical evidence at:

`docs/audits/sql/20261016151919_add_candidate_staff_access_audit.production-record.sql`

It is deliberately outside `supabase/migrations` and is **not an executable migration**.

A critical repository overlap was then found: the checked-in `20261014190000_add_verified_international_job_workflow.sql` already creates `staff_roles` and `audit_logs` with semantically equivalent columns, role constraints, indexes, RLS enablement and privilege revocations. The production migration ledger does not contain `20261014190000`; production instead records the original creation under `20261016151919`. Replaying both DDL statements in one clean migration chain would attempt to create the same tables twice.

Therefore:
- Keep the recovered production SQL archived for provenance.
- Keep the existing repository migration as the clean-database source for these two relations.
- Do not add the recovered production DDL as a second active migration.
- Treat the production/repository timestamp and migration-content difference as migration-history drift that must remain documented; do not apply either migration to production as part of this PR.

## Clean-database certification update

`scripts/database-certification.sh` now applies the checked-in candidate-application migration `20261016150000_add_private_candidate_applications.sql` after the existing jobs/workflow baseline and before staff-vacancy publishing.

It also verifies on disposable PostgreSQL that:
- Candidate application, candidate notes, staff roles and audit tables exist.
- RLS is enabled on all four tables.
- anon and authenticated have no SELECT privilege on those private tables.
- The candidate CV bucket exists, remains private and has the expected 5 MiB limit.

This exercises the actual checked-in baseline rather than applying the archived production DDL twice. The atomic RPC certification remains a separate isolated PostgreSQL test.

## Remaining validation gates

1. Obtain a fresh CI run for the latest PR head and verify the full migration certification, candidate application checks and atomic audit certification pass.
2. Review the complete PR diff and resolve the reported mergeability state.
3. Keep the recovered migration archive and repository/production history difference documented.
4. Do not apply any PR #111 migration to production or deploy the Edge Function without separate authorization.

## CI and safety

- Code commit `c4596666832e106d2ab9af1749f318d2d5d37014` passed Phase 0 CI, including application validation, isolated PostgreSQL certification, atomic candidate audit certification, migration validation, repository integrity, dependency scanning and secret scanning.
- Phase 4C tooling validation and backup executor validation for that code commit also passed.
- The later recovery, archive and certification-script commits require a fresh CI run; no run was returned for their latest head during this review.
- Production inspection was read-only. No production migration, Edge Function deployment, secret, Cloudflare setting or production deployment was changed.
- PR #111 remains draft and unmerged.
