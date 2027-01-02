# Production migration reconciliation — 1 January 2027

## Scope and safety

This is a read-only reconciliation of the Job-Grid production Supabase migration ledger against the `main` branch SQL files and the live public-schema inventory.

- Production project: Job-Grid Supabase project.
- No SQL writes, DDL, migrations, data updates, Edge Function deployments, or production configuration changes were performed.
- This report is evidence for review only. It is not authorization to apply or repair migrations.
- Object presence is not proof that a particular migration created the object. Where timestamps, names, or source files differ, the mapping remains provisional until SQL definitions and migration history are reconciled.

## Production migration ledger

The live production ledger contains these nine entries:

| Production version | Production name | Candidate repository file | Finding |
|---|---|---|---|
| `20261007070116` | `phase_0_restrict_rls_auto_enable_execute` | `20261007070116_phase_0_restrict_rls_auto_enable_execute.sql` | Exact filename/version match. |
| `20261007070123` | `phase_0_verify_automatic_rls_backstop` | `20261007070123_phase_0_verify_automatic_rls_backstop.sql` | Exact filename/version match. This is a controlled probe that creates and drops a test table, not a lasting domain schema migration. |
| `20261014180748` | `create_job_catalog_and_jobs` | `20261014120000_create_job_catalog_and_jobs.sql` | Likely functional counterpart: production has `job_categories` and `jobs`. Version differs; checksum/history equivalence has not been proven. |
| — | — | `20261014093000_create_country_options.sql` | Repository-only ledger entry. Production `country_options` exists with 249 rows, but the ledger has no separate country-options entry. It may have been bundled into another migration or created by another controlled process; provenance is unresolved. |
| `20261016151832` | `add_private_candidate_applications` | `20261016150000_add_private_candidate_applications.sql` | Likely functional counterpart: production has `candidate_applications` and `candidate_application_notes`. Version differs; exact equivalence remains unproven. |
| `20261016151919` | `add_candidate_staff_access_audit` | **No matching SQL file found on current `main`.** | Production has `audit_logs`, but the migration source is missing from the current repository tree. Recover the original migration or establish its exact replacement before changing migration history. |
| `20261019111821` | `staff_vacancy_publishing` | `20261018100000_staff_vacancy_publishing.sql` | Likely functional counterpart: production has `staff_job_source_verifications`, `staff_vacancy_transition`, and `staff_vacancy_save_draft`. Version differs; exact equivalence remains unproven. |
| `20261021125820` | `add_candidate_preferred_destinations` | `20261021120000_add_candidate_preferred_destinations.sql` | Production has the `candidate_applications.preferred_destinations` column. Version differs; likely counterpart, but checksum/history equivalence remains unproven. |
| `20261021172436` | `create_private_job_submissions` | `20261021150000_create_private_job_submissions.sql` | Production has `job_submissions`. Version differs; likely counterpart, but checksum/history equivalence remains unproven. |
| `20261021172448` | `atomic_job_submission_review` | `20261021170000_atomic_job_submission_review.sql` | Production has `staff_job_submission_review(uuid, uuid, text, text)`. Version differs; likely counterpart, but checksum/history equivalence remains unproven. |

## Repository migrations not represented in the production ledger

### 1. Verified international job workflow

File: `20261014190000_add_verified_international_job_workflow.sql`

The migration defines a broader ingestion, occupation, employer and verification model. The live production inventory does **not** contain these expected tables:

- `occupations`
- `occupation_aliases`
- `employers`
- `job_sources`
- `source_connections`
- `job_dedupe_keys`
- `job_duplicate_candidates`
- `vacancy_sources`
- `vacancy_evidence`
- `eligibility_assessments`
- `verification_reviews`
- `publication_records`
- `ingestion_jobs`
- `ingestion_errors`

The live `jobs` table also lacks the workflow-specific columns `occupation_id`, `employer_id`, `international_eligibility`, `visa_sponsorship`, and `record_version`. The functions `job_publication_gate_passed`, `review_job`, `publish_verified_job`, `unpublish_job`, and `set_job_source_enabled` were not found.

Some objects mentioned by the file, such as `audit_logs` and `staff_roles`, do exist in production, but that does not establish that this full migration was applied. The overall evidence indicates that the migration is not deployed as a complete unit.

### 2. Base occupation catalogue seed

File: `20261015120000_seed_base_occupation_catalogue.sql`

The seed depends on the occupation schema from the preceding workflow migration. Since production has no `occupations` table, the seed is not represented in the live production schema. Do not apply this seed independently.

## Additional production evidence

- `country_options`: 249 rows.
- `job_categories`: 25 rows.
- `jobs`: 69 rows.
- `candidate_applications`: 0 rows.
- `job_submissions`: 0 rows.
- `staff_job_source_verifications`: 69 rows.
- All inspected application and staff tables had RLS enabled.

The current public schema therefore represents a smaller core job-board and staff-review workflow, not the full occupation/international-ingestion model currently present in the repository.

## Required reconciliation before any migration

1. Recover the missing source for production ledger entry `20261016151919_add_candidate_staff_access_audit`, or document a reviewed replacement with evidence of equivalent SQL.
2. Compare the SQL definitions and object-level effects of the version-mismatched pairs listed above. Do not infer equivalence from names alone.
3. Establish the origin of `country_options` and its 249 production rows, including whether it was bundled into the core catalogue migration.
4. Decide whether the international workflow and occupation catalogue are intentionally deferred or should be brought into production. If needed, prepare a separately reviewed migration plan based on the actual live baseline.
5. Verify migration checksums/history and run all proposed SQL against a disposable PostgreSQL/Supabase environment before seeking production approval.
6. Keep the four Business Manager migrations in PR #107 out of production until their own isolated integration and tenant-isolation tests pass.

## Release decision

**No production migration should be applied based on this reconciliation alone.** The migration history has unresolved source/version drift, and the two occupation-related migrations are not deployed in production. A safe next step is to recover the missing migration source and create an explicit, reviewed baseline-to-repository mapping.

## Follow-up source-recovery investigation — 1 January 2027

A read-only GitHub history investigation was performed for the missing production ledger entry `20261016151919_add_candidate_staff_access_audit`.

- Exact-filename path history query returned no commits for `supabase/migrations/20261016151919_add_candidate_staff_access_audit.sql`.
- GitHub code searches for the version and migration name returned no matching repository results.
- Commit searches for `20261016151919`, `add_candidate_staff_access_audit`, and `candidate_staff_access_audit` returned no matching commits.
- The merged candidate application PR #58 (16 October 2026) was inspected, including its commit list and changed-file list. It contains `20261016150000_add_private_candidate_applications.sql`, but no separate staff-audit migration. Its staff Edge Function writes events to `audit_logs`, but the PR does not define the missing migration's DDL.
- The repository's recorded migration-file history contains no later addition or deletion of the missing filename. Branch searches also did not identify a matching audit or candidate migration branch.

**Conclusion:** the original SQL cannot currently be recovered from the connected repository's accessible Git history, branches, or PR #58. The production ledger entry is real evidence of a migration version recorded in production, but its source is not represented in the repository history examined. It may have been created outside the tracked repository (for example, from an uncommitted local migration or a direct operational process); this remains a hypothesis, not a proven origin.

**Next safe recovery sources:** check historical developer workspaces/backups, archived repository bundles, CI artifacts, and any saved Supabase CLI migration directories from the period. Compare any recovered SQL against the live definitions of `audit_logs`, relevant indexes, policies, grants, triggers, and functions. Do not reconstruct or apply a replacement merely from the migration name or current object presence.

No production changes were made during this investigation.


## Follow-up recovery check — GitHub Actions artifacts and historical refs

The repository's GitHub Actions artifacts and historical workflow runs were inspected for 16–17 October 2026, around the production ledger entry and candidate-application work.

- The candidate-application PR #58 workflow runs from 16 October have retained artifacts named `gitleaks-results.sarif` only. No SQL dump, migration bundle, database schema export, or application build artifact containing migration source was listed for those runs.
- The wider 16–17 October artifact inventory likewise exposed security-scan SARIF artifacts for the relevant commits, not migration backups or SQL source bundles.
- The repository branch inventory includes the original `feat/job-grid-internal-applications` branch at PR #58's head commit, and that branch's PR file list still contains only `20261016150000_add_private_candidate_applications.sql` as the candidate-application migration. It does not contain the missing `20261016151919_add_candidate_staff_access_audit.sql`.
- No GitHub Releases were found that could provide an archived source bundle for this period.

**Finding:** the connected GitHub repository does not currently expose an Actions artifact, release bundle, or branch copy that recovers the missing SQL. The available historical CI artifacts are security-scan outputs and are not a database backup or source of migration DDL.

**Next recovery source:** the missing file must be sought outside the currently accessible GitHub repository artifacts, such as a developer workspace/repository clone, an archived ZIP/tarball, a CI system outside GitHub Actions, or a saved Supabase CLI migrations directory. If none exists, the safe fallback is to document that the original source is unrecoverable and prepare a separately reviewed, evidence-based replacement only after capturing the exact live `audit_logs` schema, constraints, indexes, triggers, policies, grants, and relevant function definitions. This fallback must not rewrite the existing production ledger or be applied to production without explicit authorization.


## Follow-up live audit-log inspection — 2 January 2027

A read-only catalog inspection was performed against the live production `public.audit_logs` table. It captured columns, constraints, indexes, triggers, RLS flags, policies, grants, and public functions whose definitions reference the table.

### Live table definition evidence

- Columns: `id uuid primary key default gen_random_uuid()`; nullable `actor_id uuid`; required `action text`; required `entity_type text`; nullable `entity_id text`; required `details jsonb default '{}'`; required `created_at timestamptz default now()`.
- Constraints: primary key on `id`; `actor_id` references `auth.users(id)` with `ON DELETE SET NULL`; action and entity type are trimmed-length checked (2–120); details must be a JSON object.
- Indexes: primary key; `(entity_type, entity_id, created_at DESC)`; and `(actor_id, created_at DESC)`.
- RLS is enabled; FORCE RLS is not enabled.
- No policies were returned for `public.audit_logs`.
- No non-internal triggers were returned.
- The inspected table grants show `service_role` has INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES and TRIGGER; `postgres` has the corresponding owner/admin privileges. No table grants to `anon` or `authenticated` were returned.

### Code-path evidence and implications

The repository migration `20261016150000_add_private_candidate_applications.sql` creates the private candidate application and notes tables, enables RLS on those two tables, and revokes public/anon/authenticated access. It does **not** create `audit_logs`. This supports treating production ledger entry `20261016151919_add_candidate_staff_access_audit` as a separate schema change whose source remains missing; it does not prove the exact original DDL.

The deployed production `staff-applications` Edge Function uses the service-role client and writes audit events for candidate CV access, status changes, and internal notes. The current repository version has the same pattern. CV-access audit insertion is checked and causes the request to fail closed if audit insertion fails. In contrast, status-change and internal-note audit insert results are not checked; those API paths can return success even if the audit insert fails. This is a code-path reliability gap, separate from the missing migration-source question.

The inspected live database functions `staff_job_submission_review`, `staff_vacancy_transition`, and `staff_vacancy_save_draft` also insert audit rows inside their database function transactions. Their presence demonstrates that audit logging is used by multiple staff workflows, but does not establish which migration created the table.

### Conclusion and safe next step

The live table's structure and access pattern are consistent with a restricted, service-role-mediated audit log. No public-facing RLS policy or trigger-based audit mechanism was found. The evidence does not recover the missing migration's exact SQL, nor establish whether the original migration also created additional objects not currently visible in the inspected table definition.

Do not create a replacement migration or change production grants/policies from this evidence alone. Keep the original migration ledger entry intact. The next safe engineering task is to address the unchecked audit-insert results in the staff application status and note paths through a separately reviewed code change, while retaining the existing least-privilege service-role access model. Any schema replacement still requires source recovery or an explicit reviewed baseline-to-replacement plan and disposable-database validation.
