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

Status changes now lock the application row with `SELECT ... FOR UPDATE` before updating it. The audit details record both `previous_status` and the new `status`, so concurrent changes have an ordered and useful transition record. Both mutation and audit insert remain inside the same PostgreSQL transaction.

## Release blocker: migration provenance

The current `main` migration tree does not contain authoritative creation migrations for `public.staff_roles` or `public.audit_logs`. These relations exist in production, but their original migration DDL was not recovered during the migration reconciliation work.

The isolated PR test fixture creates synthetic versions of those tables, so its success proves the RPC's transaction behavior against that fixture; it does **not** prove that a clean database can build the complete schema from the checked-in migration history.

Do not merge or apply this migration to production until the authoritative migrations for both prerequisite tables are recovered and included/reconciled, or a separately reviewed canonical baseline is established. Do not reconstruct their DDL from the production inspection alone.

## Safety and verification

- Production inspection was read-only.
- No production migration, Edge Function deployment, secret, Cloudflare setting or deployment was changed.
- The latest CI run before the status-transition enhancement passed, including application tests and the synthetic PostgreSQL 17 atomicity test.
- The status-transition enhancement and its new assertion require a fresh CI run.
- PR #111 remains draft and unmerged.