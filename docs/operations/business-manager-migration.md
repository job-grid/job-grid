# Job-Grid Business Manager migration

## Goal
Move the Job-Grid Business Manager out of AppDeploy and into the existing job-grid/job-grid GitHub repository and Cloudflare deployment. Keep the current AppDeploy production application available until the replacement is verified and the owner explicitly approves cutover.

## Current source application
- AppDeploy app: job-grid-business-manager-ap2c0l
- Production URL: https://job-grid-business-manager-ap2c0l.v2.appdeploy.ai/
- Manager route: /manager
- Source snapshot inspected: 1798393324617
- Frontend: React 19 + Vite + TypeScript.
- Current frontend imports @appdeploy/client for authentication, API calls, and invitations.
- Backend uses @appdeploy/sdk for API routes, database records, file storage, roles/invites, AI screening and recruitment reports.
- Existing capabilities include public job listings and applications, CV upload and staff-only CV access, AI CV screening with human decision safeguards, AI job advert drafting, aggregate recruitment reports, team access, and records for jobs/employers/applications/campaigns/payments.

## Existing destination
- GitHub repository: job-grid/job-grid
- Migration branch: migration/business-manager-to-cloudflare
- Existing Cloudflare Pages project: job-grid. Verify deployment configuration and build output before adding routes.
- Keep the existing public Job-Grid site and PWA work on their own branches/PRs; integrate deliberately after reviewing overlap.

## Migration rules
1. Do not merge to main, deploy production, change DNS/custom domains, or disable/delete AppDeploy during migration without explicit approval.
2. Do not copy secrets, credentials, CV contents, applicant personal data, or production database dumps into Git.
3. Preserve existing applicant records, CV files, job records, staff identities and role boundaries through a separately verified export/import process. Do not assume source data is empty.
4. Replace AppDeploy SDK dependencies with supported destination services. Preferred architecture is Cloudflare Pages for the frontend, Cloudflare Worker/API for server-side routes, Cloudflare R2 for private CV objects, and a durable database selected after inspecting the current Job-Grid database and authentication setup.
5. Use signed/short-lived CV access, server-side authorization, audit logging, and deny-by-default access. Never make CV objects publicly readable.
6. Keep AI screening advisory only. Employment decisions remain with authorised human reviewers; do not send applicant contact details or raw CV files to AI.
7. Do not change the public application fee/payment flow as part of this manager migration unless separately approved. Existing KSh 3,500 applicant-payment requirements must be reconciled with the current public site before enabling submissions.

## Work plan
- [x] Inspect the AppDeploy source application and identify platform-coupled frontend/backend APIs.
- [x] Create an isolated migration branch from the current GitHub main branch.
- [ ] Inventory every source file, route, SDK call, secret name, database table, storage bucket, and scheduled/realtime dependency.
- [x] Inspect existing Job-Grid Cloudflare Pages configuration and database/auth setup; select compatible target services.
- [ ] Implement the manager frontend and API without AppDeploy runtime dependencies.
- [ ] Build secure data export/import tooling and reconcile record counts, ownership, and CV object checksums before cutover.
- [ ] Add migration-specific tests and run CI.
- [ ] Deploy only to a non-production preview and verify mobile/desktop, auth, role boundaries, job CRUD, application/CV flow, AI workflows, and reports.
- [ ] Obtain explicit approval for production cutover.
- [ ] Cut over and retain AppDeploy rollback access until post-cutover reconciliation succeeds.


## Verified Job-Grid Supabase target (read-only audit, 2026-12-28)
- Project ID: `tnrdovdhlwitjzecduxa`; active/healthy; PostgreSQL 17; region Europe West.
- Existing database contains the public catalogue and recruitment workflows; reuse is preferred over introducing a second database.
- Five active Edge Functions inspected: `staff-jobs`, `job-submissions`, `submit-application`, `staff-job-submissions`, and `staff-applications`.
- Staff Edge Functions verify the Supabase access token with Auth and read `staff_roles` server-side. Existing role labels include `reviewer`, `publisher`, `system_admin`, and `auditor` (the full source also has a narrower role set for some endpoints). Preserve per-action authorization; do not collapse roles into a single staff boolean.
- Public submission endpoints perform input validation, origin checks and rate limiting where implemented. Keep abuse protections and honeypot behavior.
- Candidate CV bucket: `candidate-cvs`; private (`public=false`); 5 MiB file limit. CV access in `staff-applications` is reviewer/system-admin restricted, uses a 60-second signed URL, and writes an audit event before returning the URL.
- Auth user count observed: 3. Staff-role rows observed: 2 reviewers and 1 system_admin. These are live counts, not a complete identity export.
- Storage policy inspection returned no rows for the inspected storage/public tables. This does not prove every access path; current Edge Functions use the service role. Do not add broad client policies.
- A code-path concern: `staff-applications` status changes return success even if the subsequent audit-log insert fails. The migration should make status update + audit event atomic (prefer a narrowly scoped database RPC/transaction) and test it.
- `staff-jobs` draft creation and vacancy transitions already use database RPCs for atomic audit behavior. Reuse those invariants.
- Existing candidate application function accepts PDF/DOC/DOCX up to 5 MiB and removes the uploaded CV if the application insert fails. Preserve this cleanup behavior.

## Revised target architecture
- Keep Supabase Auth, PostgreSQL and the private `candidate-cvs` bucket as the system of record initially; do not move CVs to R2 unless a measured need and verified migration plan justify it.
- Host the Manager UI on the existing Cloudflare Pages site/repository.
- Put privileged manager operations behind Cloudflare Worker routes or retained Supabase Edge Functions during a staged transition. Do not expose service-role keys in the browser or GitHub.
- Reuse current staff role checks and RPCs. Prefer retaining the existing Edge Functions until equivalent Worker routes have parity tests; avoid a risky all-at-once backend rewrite.
- Reconcile AppDeploy Manager data separately. The Supabase project is the public Job-Grid backend and is not proof that AppDeploy Manager records, users, files or AI settings have already been migrated.

## Updated audit checklist
- [x] Identify the target Supabase project and verify it is healthy.
- [x] Inspect the five active Supabase Edge Functions and their authentication/authorization behavior.
- [x] Confirm private CV bucket configuration and current staff identity/role counts.
- [ ] Complete AppDeploy Manager route, data model, AI, storage, invitation and realtime dependency inventory.
- [x] Inspect Cloudflare Pages project, Git integration, deployment workflow, Worker inventory and routing mode.
- [ ] Build the manager UI and API compatibility layer on this branch.
- [ ] Add parity tests for all roles, audit failures, CV access, and submission protections.

## Important unresolved dependencies
- AppDeploy data export capability and a verified export of existing production records/CV objects have not yet been established.
- AppDeploy account/auth identities and staff-role migration require a secure identity-mapping plan; passwords must never be exported.
- Destination database, authentication provider, private object storage and AI provider credentials must be confirmed from the existing Job-Grid infrastructure, not guessed.
- The existing Cloudflare Pages project configuration and routing must be reviewed before deciding how /manager and public API routes are hosted.

 
## Verified Cloudflare destination inspection (read-only, 2026-12-28)
- Cloudflare account used: Job-Grid account; Pages project job-grid; project ID 5e8c17b6-a724-4cbd-b95a-0798d9c5f714.
- Git integration points to job-grid/job-grid with production branch main. Preview branches include * and exclude docs/*.
- Build configuration: npm run build, output directory dist, repository root.
- Existing domains are job-grid-dpe.pages.dev and jobs-grid.co.ke. No DNS/domain changes were made.
- Pages project reports uses_functions=false and no environment variables configured in either preview or production in the inspected response. There is currently no Pages Functions backend or configured Pages runtime binding for the Manager.
- Cloudflare Worker script inventory returned an empty list for this account. No standalone Worker currently exists for the Manager.
- Latest migration-branch preview deployment succeeded: b6e4c05f, built from commit 4fa0de8e2b5edeb33f3a175e3632a6420270eaa6. This is preview only; production remains on its existing deployment.
- The production workflow is gated to refs/heads/main and deploys dist to the production Pages project. It runs lint, syntax check, tests, build, token/project validation and public-site smoke checks. Do not push migration changes to main or trigger production deployment as part of this work.

## Expanded AppDeploy Manager dependency inventory (source snapshot 1798393324617)
- Frontend platform dependencies: @appdeploy/client provides current-user lookup, sign-in redirect, sign-out, authenticated API requests and pending team-invite code handling.
- Backend platform dependencies: @appdeploy/sdk provides route registration, JSON/error helpers, auth and role middleware, role listing/invitations, database CRUD/transactions, private file storage, AI generation/extraction, and WebSocket notifications.
- Manager routes observed include /api/records CRUD; /api/team listing/invite/join; /api/applications/:id/cv and /cv-content; /api/applications/:id/screen; /api/jobs/generate-advert; /api/recruitment/report; plus public /api/public/jobs and /api/public/applications.
- Business records are stored in AppDeploy table jobgrid_records with types job, employer, application, campaign, and payment. The source backend reads/writes this table and uses AppDeploy-generated record IDs.
- CVs are written to AppDeploy storage under private-applications/; staff CV access has both a signed-URL route and a base64 content route. The source upload limit is 1 MiB, PDF/DOC/DOCX only. This is distinct from the existing Supabase public application flow's 5 MiB limit; do not silently conflate or change either behavior.
- Team roles in the AppDeploy source use staff and admin with admin-only invitation/listing. These identities are separate from the existing Supabase reviewer, publisher, system_admin, and auditor roles. A mapping and ownership decision is required before staff sign-in is migrated.
- AI features include CV screening (evidence-based and advisory only), job advert drafting (draft only; no invented facts), and aggregate recruitment reporting (no applicant-level personal data sent to AI). Preserve current safety prompts and human review.
- Realtime files implement entity subscription registration/removal and entity.update WebSocket notifications through AppDeploy ws. The Manager frontend source inventory did not show direct WebSocket client usage in the searched files; determine whether realtime is still operationally required before replacing or dropping it.
- The source app's production records, AppDeploy user identities, invitation state, storage objects and AI configuration have not been exported or reconciled. No data migration or source-app changes were performed.

## Cloudflare implementation decision
- Do not implement a Worker against assumed bindings: the inspected account has no existing Manager Worker and the Pages project has no Functions or configured runtime environment variables.
- Before implementation, define a dedicated Manager API boundary and authentication model. Reuse the existing Job-Grid Supabase project where appropriate, while preserving the separate AppDeploy Manager dataset until export and reconciliation are proven.
- Prefer a dedicated Worker with narrowly scoped Supabase server-side credentials stored as Cloudflare secrets, or a deliberate Pages Functions design if it better fits repository routing. Never expose service-role credentials to browser code.
- Keep the Manager route isolated from the public site and ensure preview builds can test it without touching production data or production secrets.


## Authentication and authorization design decision (2026-12-28)
- The existing public-site staff pages already use Supabase Auth password sign-in from the browser with the publishable key, then send the user's access token as a Bearer token to JWT-protected Supabase Edge Functions. The functions perform the actual staff-role check server-side.
- This is the strongest existing identity foundation for the new Manager; do not create a second password store or migrate passwords out of AppDeploy.
- The Manager should authenticate with the existing Job-Grid Supabase Auth project, then call server-side endpoints that validate the Supabase JWT and query staff_roles for the exact required action. A browser-visible publishable key is acceptable; service-role credentials must remain in Worker/Edge Function secrets only.
- Do not assume AppDeploy roles staff/admin automatically map to Supabase reviewer/publisher/system_admin/auditor. These role sets have different names and likely different permissions. Until the owner approves an identity/role mapping, Manager access must fail closed rather than grant admin privileges based only on a valid login.
- Existing staff.js is a concrete reference implementation for sign-in, token handling, sign-out, session refresh and secure function calls. Reuse its security pattern, not its candidate-review UI or role assumptions.
- Proposed staged authentication: (1) Supabase Auth login; (2) server validates JWT; (3) server loads staff role and active status; (4) route checks action-specific capability; (5) every sensitive CV access and state-changing action writes an audit event; (6) client never receives service-role credentials.
- Existing AppDeploy admin invitation workflow cannot be declared migrated until invited identities and outstanding invitations are reconciled. Do not invite, create, disable or delete production users as part of this code-only design step.

## Preview verification
- Cloudflare Pages preview for commit 3ce82bbf completed successfully (build and deploy stages both success).
- Preview URL: https://38a1ac0a.job-grid-dpe.pages.dev
- This preview contains the public site at the current migration branch state; it is not yet a working Manager replacement. No production environment was touched.


## Route-level authorization verification (read-only, 2026-12-28)
- Re-fetched the exact Job-Grid project reference from Supabase project listing: `tnrdovdhlwitjzecduxa`. Use this exact ref for future Supabase operations; the earlier note contained a transposition.
- `staff-applications` verifies the bearer JWT with Supabase Auth, loads role rows from `staff_roles`, and permits list access to reviewer, publisher, system_admin and auditor. Status changes are allowed to reviewer, publisher and system_admin. CV access and internal notes are restricted to reviewer and system_admin. Auditor is read-only for this endpoint.
- CV retrieval creates a 60-second signed URL and writes the CV-access audit event before returning the URL. If the audit insert fails, the function returns an error and does not return the URL.
- `staff-applications` currently updates application status and then attempts an audit insert separately; it ignores audit insert failure and can return success without an audit record. Internal-note creation has the same separate-write pattern. Replace these with narrowly scoped atomic database operations before Manager migration parity is claimed.
- `staff-jobs` permits reviewer, publisher and system_admin to view/manage draft/source-verification workflow. Only publisher and system_admin can publish, bulk-publish or close vacancies. Draft save and vacancy transitions call database RPCs that commit the business change and audit record atomically.
- Read-only schema inspection confirms `staff_roles` columns are user_id, role, granted_by and created_at; no active/deactivated status column was present in this table. Do not assume an active flag exists here; verify any separate account-suspension mechanism before designing an “active staff” check.
- The role matrix above is the existing public-site capability model, not an approved mapping for AppDeploy Manager's separate staff/admin accounts. Keep AppDeploy identities and invitations unreconciled and deny Manager access until explicit mapping is approved.
- AppDeploy tool inventory did not expose a supported export operation for its production business records or private CV objects. Source-code access is not data export. A secure export/import and reconciliation procedure remains a hard cutover blocker.

## Latest preview verification (2026-12-28)
- Cloudflare Pages deployment `41bca10b-6d14-40de-9310-3e328c1b3b81` built and deployed successfully from commit `6e93c1263cd9f5168e841b4a2c9559d730335b91`.
- Preview URL: https://41bca10b.job-grid-dpe.pages.dev
- This verifies the existing public-site build on the migration branch only. It does not verify a Manager replacement, backend routes, authentication, or data migration.


## Data export feasibility and reconciliation design (2026-12-28)
- AppDeploy production resource inventory returned no separately uploaded resource paths, and the production secret-name inventory returned no app secrets. These results do not enumerate database records, private storage objects, or platform-managed auth identities; they must not be interpreted as empty datasets or proof that the backend has no configuration.
- The AppDeploy database SDK reference documents bounded `db.list(table, { limit, nextToken, appdeploy_system_id: true })` pagination and consistent `db.get` reads. The storage SDK reference documents paginated `storage.list({ prefix, limit, nextToken })`, followed by `storage.read(paths)` for content. These are app-runtime SDK capabilities, not an external administrative export endpoint exposed by the connected tools.
- The inspected AppDeploy source stores manager records in `jobgrid_records`; record types include job, employer, application, campaign and payment. Application records refer to CV objects under `private-applications/`. Preserve original AppDeploy physical record IDs separately from any destination UUIDs and keep a durable old-ID-to-new-ID mapping.
- Do not use the public application endpoints as an export mechanism. They are submission workflows, not a complete export, and would not preserve all business record types, original identifiers, timestamps, relationships, payment references, AI review metadata, or storage object metadata.
- A production export should be implemented only as a controlled, owner-authorized, server-side, read-only export job in the source app (or another officially supported AppDeploy export facility if one becomes available). It must use bounded pagination, persist resumable checkpoints, avoid putting payloads into logs or GitHub, and write encrypted export artifacts to an approved private destination. No export route or job has been created or run.
- Export separate manifests for: (1) every `jobgrid_records` type and count; (2) record IDs, type, relationships and timestamps; (3) CV object paths, byte sizes, content types and cryptographic checksums; (4) team identity/invite metadata that can be lawfully exported without credentials; and (5) payment records/references. Never export passwords, access tokens, session cookies, raw authentication secrets, or unnecessary applicant data.
- Before import, compare source and destination counts by record type, validate all foreign-key/reference mappings, compare CV object counts/byte sizes/SHA-256 checksums, and verify representative records and CV downloads under the intended role matrix. Keep a signed reconciliation report with explicit zero-unexplained-difference criteria. Failed or incomplete pages/objects must remain visibly unresolved, never treated as absent.
- Import must be idempotent: stable source IDs, deterministic mapping, duplicate detection, resumable batches, and a receipt per batch. Preserve payment history as read-only evidence; do not re-run charges, change application fees, or trigger payment callbacks.
- Cutover sequence (not yet authorized): freeze writes briefly only after owner approval; run final delta export; import and reconcile; validate role access and audit trails; switch traffic only after separate explicit approval; retain AppDeploy rollback and source data until post-cutover acceptance.
- Current status: export is technically feasible through documented in-app SDK primitives, but no supported external export tool was found in the connected AppDeploy tool inventory. Actual source counts, object inventory, checksums, export permissions and identity records remain unverified. Do not claim migration readiness.


## AppDeploy record and CV lifecycle audit (read-only, 2026-12-28)
- Re-read the complete production source route implementation from snapshot `1798393324617`. AppDeploy stores five record types in `jobgrid_records`: job, employer, application, campaign and payment. The source record shape includes title/subtitle/status, optional amount/location/employer/salary/employmentType/description/closingDate, applicantName/email/phone, jobId/jobTitle/coverLetter, cvPath/cvFileName, createdAt and updatedAt; screening results are stored as `aiScreening` on application records.
- The source app uses AppDeploy-generated record IDs as its primary IDs and embeds those IDs in public application references (`JG-` plus the last eight characters). A migration must preserve an immutable source-ID mapping and keep legacy references resolvable; do not assume these IDs are UUIDs or directly compatible with destination table IDs.
- Public job listing reads a bounded page of up to 100 records. Manager record listing and recruitment reporting also read only one page of up to 100 records; report coverage explicitly indicates when more pages exist. Any migration/export must paginate to completion and independently reconcile total counts by record type; one-page samples are not complete exports.
- Public application submission writes the CV to private AppDeploy storage first, then creates the application record; it deletes the CV if record creation fails. Preserve this orphan-cleanup invariant in any replacement.
- AppDeploy CV upload accepts PDF/DOC/DOCX and enforces a 1 MiB limit in this Manager source. CVs are addressed by private storage paths in `cvPath`; do not copy these paths as though they were destination object keys. The source has both a signed-URL CV route and a base64 CV-content route. The replacement must not reproduce a base64 endpoint that exposes whole CV contents unnecessarily; use a short-lived authorized download link and audit it.
- AI screening stores a structured advisory result on the application record and accepts manually supplied CV text. It explicitly excludes protected/personal characteristics, treats CV text as untrusted, requires evidence against job criteria, and leaves decisions to humans. The report workflow computes aggregates from a single bounded page and labels incomplete coverage; do not claim complete totals unless all pages have been read.
- Team management is AppDeploy-specific: admin-only team listing/invitations, roles `staff` and `admin`, invitation join route, and invitation expiry. Invitation codes/tokens must never be exported or copied. Reconcile staff email identities and invitation status using a secure owner-led re-invitation process instead of migrating credentials or invite secrets.
- No supported AppDeploy bulk export/data-export tool was identified in the available account tool surface. The source routes provide application-level CRUD and private file access, but that is not a verified, complete, auditable export facility. Do not run ad-hoc production scraping or fetch bulk CV base64 through chat as a substitute.

## Data migration protocol (design; not executed)
1. Obtain a supported owner-controlled AppDeploy export or a purpose-built, access-controlled export mechanism with explicit scope, pagination, timestamps, record-type counts and storage-object manifest. Keep the export encrypted and outside GitHub/chat logs.
2. Export metadata first (no CV bytes) and produce counts by record type, status, date range, and stable source ID. Verify pagination reaches the end and capture a source snapshot timestamp.
3. Export private CV objects through a secure transfer path. Create a manifest mapping source `cvPath` to destination object key, file size, MIME type, cryptographic checksum and owning application source ID. Keep all objects private.
4. Import into isolated destination staging tables/bucket, preserving source IDs in a dedicated legacy-ID column and mapping table. Do not overwrite the existing public Job-Grid catalogue or candidate applications by guessing matches.
5. Validate record counts, required fields, foreign-key/linkage integrity (application-to-job), CV object counts, checksums, MIME/size constraints, duplicate detection, and legacy application-reference resolution. Compare sampled records and CV files through authorized reviewers.
6. Reconcile AppDeploy staff emails and role ownership separately. Do not map `admin` to `system_admin` or grant privileges automatically. Owner approves each identity/role mapping; users establish access through the destination identity provider.
7. Run a controlled dual-read or read-only comparison period, then obtain explicit cutover approval. Keep AppDeploy unchanged and available for rollback until post-cutover counts, CV retrieval, payment records and audit checks pass.
- Status: protocol documented only. No production data, CV objects, identities, invitations or payment records were exported, imported, modified or deleted.


## Destination schema inventory and staging design (read-only audit, 2026-12-28)
- Inspected the live Job-Grid Supabase public schema with verbose table metadata; no DDL or data writes were performed. The nine public tables returned were: `country_options`, `job_categories`, `jobs`, `candidate_applications`, `candidate_application_notes`, `staff_roles`, `audit_logs`, `staff_job_source_verifications`, and `job_submissions`.
- Observed row estimates/counts from the schema inventory: `jobs` 69; `candidate_applications` 0; `candidate_application_notes` 0; `staff_roles` 3; `audit_logs` 0; `staff_job_source_verifications` 69; `job_submissions` 0; `job_categories` 25; `country_options` 249. Treat these as point-in-time inventory values, not an AppDeploy export or a migration reconciliation.
- The existing public `jobs.id` is UUID and is referenced by `candidate_applications.job_id`, `staff_job_source_verifications.job_id`, and `job_submissions.created_job_id`. AppDeploy record IDs are platform-generated strings and must not be cast to UUID or used as destination primary keys without validation.
- `candidate_applications` contains private candidate fields and a private CV storage path; its comment explicitly reserves access for trusted server-side workflows. `candidate_application_notes` are confidential internal notes. Neither table is a safe generic landing area for AppDeploy manager records.
- `staff_roles` uses a composite key of `user_id, role` and references `auth.users`; existing roles include `system_admin`, `source_admin`, `collector`, `reviewer`, `publisher`, and `auditor`. Do not add AppDeploy staff/admin records to this table until each identity and capability mapping is approved.
- The inspected public schema contains no dedicated employer, campaign, or payment tables corresponding to the AppDeploy record types. Do not repurpose `job_submissions` for employers or `audit_logs` for payments/campaigns.
- The existing catalogue is intentionally public-facing and restricted to curated vacancy advertisements. Keep AppDeploy manager jobs in an isolated import namespace until an explicit matching/reconciliation decision says which, if any, should become public catalogue rows.
- Proposed isolated staging model (design only; not created): separate `business_manager_import` schema or separately provisioned isolated database; batch manifest; one staging relation per source record family (jobs, employers, applications, campaigns, payments); immutable source record ID stored as text; source snapshot/batch ID; source created/updated timestamps; raw source payload encrypted/restricted outside Git where it contains personal or financial data; explicit validation state and error reason; and a source-to-destination mapping table with unique source-system + source-record-ID constraints.
- CV metadata should be a separate private manifest keyed by source application ID, recording source path, destination object key, byte size, MIME type and SHA-256 checksum. CV bytes must remain in private storage and must never be committed to GitHub or copied into SQL migration files.
- Import should be idempotent and append-only at first: no automatic updates to existing public jobs/applications, no guessed employer/job matching, no payment processing, no staff-role grants. Promote a staged row only after human-approved mapping and validation, through a narrow audited server-side workflow.
- Before staging is provisioned, confirm whether the project has a safe isolated database/branch or another private staging destination and whether its plan supports it. No staging schema, table, bucket, role, policy, function, or migration was created in this audit.
- Migration history remains nine applied versions as inspected. This schema inventory does not prove that all non-public schemas or external storage objects are empty; it only records the public-table inventory returned by the schema inspection.

## Updated staging readiness status
- [x] Inspect current public table names, columns, primary keys and foreign-key relationships.
- [x] Confirm the UUID destination key collision risk against AppDeploy string IDs.
- [x] Identify public catalogue and private candidate tables that must not be used as generic staging tables.
- [x] Define an isolated staging design without applying it.
- [ ] Confirm an approved isolated destination and retention/security model for staging data.
- [ ] Obtain owner-authorized complete AppDeploy record and CV export with manifests.
- [ ] Approve AppDeploy-to-Supabase identity and role mapping.
- [ ] Implement and validate import tooling only after the above prerequisites.


## Staging destination feasibility check (read-only, 2026-12-28)
- Rechecked the exact Job-Grid Supabase project: status `ACTIVE_HEALTHY`, PostgreSQL 17.11, region `eu-west-1`.
- The connected Supabase organization reports plan `free`.
- Supabase development-branch inventory returned no branches.
- No isolated database branch is currently available. Do not create import tables in the live production database as a substitute for staging.
- The safe next destination is a separately isolated Supabase project or another approved private database environment, with its own credentials, private storage and access controls. This must be evaluated for cost, capacity, backup/retention, region and data-protection requirements before creation.
- No new project was created, no cost was quoted or accepted, and no production or staging database was modified.
- Until an isolated destination is approved, continue only with source-independent design, code review and synthetic-data tests. Never place real applicant data, payment details, CVs or secrets in test fixtures or GitHub.

## Staging gate decision
- [x] Confirm organization plan and current branch inventory.
- [x] Confirm no existing isolated Supabase branch is available.
- [x] Record that production-schema staging is not approved.
- [ ] Owner selects and approves an isolated staging destination and any associated cost.
- [ ] Verify backup/retention and private storage controls for that destination.
- [ ] Only then prepare a staging-only schema migration and synthetic-data validation.


## AppDeploy API and feature-parity matrix (source snapshot 1798393324617; read-only review, 2026-12-28)

| Source route / capability | Source access rule | Required replacement behavior | Current migration status |
|---|---|---|---|
| `GET /api/health` | Public health response | Worker/API health check without exposing configuration | Not implemented |
| `GET /api/public/jobs` | Public; returns active, unexpired jobs | Preserve public filtering and pagination; do not publish unreviewed imported jobs | Not implemented |
| `POST /api/public/applications` | Public; validates applicant fields, job state, CV MIME/extension and 1 MiB limit | Preserve abuse protections, private CV upload, application-to-job linkage, and delete uploaded CV if record creation fails | Not implemented |
| `GET /api/records` | Authenticated AppDeploy `staff` | Destination server must verify Supabase JWT and a specifically approved capability; paginate all records | Not implemented |
| `POST /api/records` | Authenticated AppDeploy `staff` | Validate allowed record type and fields server-side; preserve timestamps and source-ID mapping | Not implemented |
| `PUT /api/records/:id` | Authenticated AppDeploy `staff` | Narrow update validation, ownership/capability checks, audit state changes | Not implemented |
| `DELETE /api/records/:id` | Authenticated AppDeploy `staff` | Explicit delete capability, soft-delete/retention decision, and audit record; do not silently hard-delete migrated history | Not implemented |
| `GET /api/team` | AppDeploy `admin` only | Do not expose team directory until identity/role mapping is approved | Blocked on owner role mapping |
| `POST /api/team/invite` | AppDeploy `admin`; roles `staff` or `admin` | Re-invite through approved destination identity provider; never copy invitation tokens | Blocked on owner role mapping |
| `POST /api/team/join` | Authenticated user with invitation code | Use destination invitation flow; never migrate invitation codes or password credentials | Blocked on identity reconciliation |
| `GET /api/applications/:id/cv` | Authenticated AppDeploy `staff` | Authorized reviewer-only access, short-lived signed URL, audit event must succeed before URL is returned | Not implemented; parity must be stricter than source |
| `GET /api/applications/:id/cv-content` | Authenticated AppDeploy `staff`; returns base64 CV bytes | Do not reproduce this broad base64 response; use short-lived authorized download only | Intentionally not carried forward |
| `POST /api/applications/:id/screen` | Authenticated AppDeploy `staff`; requires linked job and CV text | Advisory-only, job-evidence-based screening; exclude protected/personal traits; never automate hiring decisions; store audit metadata | Not implemented |
| `POST /api/jobs/generate-advert` | Authenticated AppDeploy `staff` | Draft-only generation grounded in supplied notes; no invented employer/pay/qualifications/contact details | Not implemented |
| `POST /api/recruitment/report` | Authenticated AppDeploy `staff` | Aggregate-only reporting with complete pagination and explicit coverage; never send applicant-level personal data to AI | Not implemented |

### Source-code issues and replacement requirements
- The source public job list reads only the first 100 records and does not expose a continuation token. The Manager records list also reads one page of 100 and returns a next token, but the frontend code must be checked to confirm whether it follows that token. The report intentionally reports one-page coverage. Replacement list/report APIs must paginate completely or clearly mark partial coverage.
- Source record update accepts a record type and title, but the backend patch shown updates only common fields and job/payment fields. It does not implement type-specific employer, application, campaign or payment business workflows beyond generic record storage. Preserve only the real behavior; do not infer additional workflows from section labels.
- Source record deletion is a direct hard delete. Migration must not repeat that behavior for imported applicant/payment history without an explicit retention and audit decision.
- Source CV signed-URL route has no visible audit write in the inspected source. The destination must require a successful audit event before releasing a signed URL, matching the stronger existing Job-Grid staff-applications behavior.
- Source CV content route returns full base64 content. Do not carry this route into the new API; browser-side extraction should use a tightly scoped authorized download path and avoid unnecessary copies.
- Source AI screening stores its structured result on the application record. The new design must preserve provenance (reviewer, time, model/provider version where available) and human-review safeguards; no automated rejection/selection.
- Source report and public list pagination limitations are source behaviors, not acceptable migration guarantees. All export/import and destination analytics must independently verify complete page traversal.
- AppDeploy `staff/admin` roles do not map automatically to the Supabase Job-Grid roles. A valid Supabase login alone must not grant Manager access. Fail closed until each person and action-specific capability is explicitly approved.

### Implementation sequence
1. Build a route contract and schema validation tests using synthetic records only.
2. Build the authentication adapter around existing Supabase Auth JWT verification and the existing role model, but keep Manager access denied until the owner-approved mapping exists.
3. Reuse existing Edge Functions for established public application and job workflows; add narrowly scoped Manager endpoints only after route-level capability and audit contracts are approved.
4. Add tests for unauthorized/role-mismatched requests, pagination exhaustion, duplicate source IDs, failed CV upload cleanup, failed audit writes, signed-URL expiry, and AI safety boundaries.
5. Verify the Manager UI in a Cloudflare preview with synthetic data only. Do not connect it to live AppDeploy records or production applicant data.
6. Keep export/import, role assignment, production deployment and cutover as separate gated work.

### Status
- [x] Re-read the complete AppDeploy backend route implementation and identify all route-level access rules.
- [x] Compare source behavior with the existing Job-Grid Supabase staff authorization model.
- [x] Record unsafe/incomplete source behaviors that must not be copied into the replacement.
- [ ] Implement replacement API routes and synthetic-data parity tests.
- [ ] Obtain owner-approved mapping of AppDeploy staff/admin identities to destination users and capabilities.
- [ ] Obtain isolated staging destination and approved cost.
- [ ] Obtain complete source export and reconcile data/CV manifests.
- No source app, live database, production deployment, DNS, user identity, invitation, CV, or payment record was changed in this review.


## Synthetic test plan and implementation gate (2026-12-28)

### Repository test harness finding
- The repository uses Node's built-in test runner (`node --test`) through `npm test`; its build and syntax-check scripts are custom Node scripts.
- The existing build script produces a static public-site bundle and explicitly does not deploy or connect to a backend. It does not currently provide a Manager API runtime.
- The inspected migration branch did not expose the previously mentioned `tests/tests.json` path through GitHub's file API. Do not assume that file exists or that test cases have run.
- No Manager replacement source module or route implementation was added in this step. This is a test design only.

### Synthetic fixtures
Use generated, fictional records only:
- Jobs: one active and unexpired, one expired, one inactive, and one with a malformed closing date.
- Applications: one linked to a valid job, one linked to a missing legacy job ID, and one with no CV.
- Employers, campaigns and payments: minimal records with unique opaque legacy IDs; payment fixture values are test-only and must not trigger payment operations.
- CV files: tiny generated PDF/DOCX fixtures with no real names, emails, phone numbers, CV text, or personal data.
- Staff identities: synthetic JWT claims and synthetic role assignments; never use real user IDs, emails, access tokens or production role rows.

### Required automated cases
1. **Authentication:** missing, malformed, expired and wrong-audience JWTs are rejected; a valid JWT with no approved Manager mapping is also denied.
2. **Authorization:** each route checks its own capability. Auditor/read-only access cannot create, edit, delete, invite, screen CVs or access CV bytes. No AppDeploy `admin` to Supabase `system_admin` implicit mapping.
3. **Pagination:** multiple pages are exhausted until no continuation token remains; repeated tokens, missing pages and provider errors fail the export visibly instead of reporting success.
4. **Legacy IDs:** IDs remain opaque strings; duplicate source-system/source-ID pairs are rejected or idempotently recognized; no cast to UUID.
5. **Job/application linkage:** only explicitly mapped job IDs are linked; unresolved references remain quarantined and do not become public vacancies.
6. **CV lifecycle:** invalid extension/MIME, oversized files and malformed content are rejected; failed record creation removes the newly uploaded object; private object access requires authorization; signed URL is not returned if audit writing fails; expiry is enforced.
7. **Audit atomicity:** a failed audit insert causes the protected status/note operation to fail without a partial business update.
8. **AI boundaries:** screening uses job-related evidence only, treats CV text as untrusted, records human-review caveats, and never emits a hiring/rejection decision; advert generation returns a draft and does not invent missing facts.
9. **Reporting:** aggregates are computed across all pages, no applicant contact fields are sent to AI, and incomplete datasets are labelled incomplete.
10. **Retention and deletion:** applicant/payment history cannot be hard-deleted through a generic CRUD route; retention actions require a separately approved, audited capability.

### Test execution policy
- Unit tests and route-contract tests must run with local in-memory/mock adapters or a dedicated isolated test project containing synthetic data.
- Never point tests at the live Job-Grid Supabase project or AppDeploy production backend.
- CI must run syntax/type checks, unit tests and build on the migration branch/preview. A passing static build alone is not proof that Manager API, authentication, storage or role parity works.
- Record test command, commit SHA, test count and failures in the migration document. Do not claim tests passed until CI or a reproducible test run supplies evidence.

### Next implementation gate
Before writing a Manager backend, choose and approve the runtime boundary: a dedicated Cloudflare Worker or Pages Functions. The current Pages project has no Functions and no configured runtime variables, and no Manager Worker exists. The selected runtime must have separate preview credentials, private Supabase access, explicit route ownership, and no access to production applicant data during synthetic testing. Do not create bindings, secrets, projects, database objects or paid resources until the destination and cost are approved.


## Dedicated Manager API runtime design proposal (2026-12-28)

### Decision status
This section is a design proposal only. It does not select or create a runtime, bind a hostname, configure secrets, connect production data, or deploy anything. The recommended option is a dedicated Cloudflare Worker because the current Pages project is a static public-site build and has no Manager Functions runtime. Owner approval is still required before implementation.

### Runtime options
- **Dedicated Worker (recommended):** separate deployable API boundary, independent preview/production settings, and explicit route ownership. It can serve Manager API routes without changing the static Pages build.
- **Pages Functions:** possible if the Manager API is intentionally colocated with the Pages project. It requires adding a Functions directory/build integration and separate preview/production bindings. Cloudflare documents that Pages Functions support a subset of Workers bindings; advanced Worker-only capabilities would favor a standalone Worker.
- Do not mix both models for the same route. One runtime must own each Manager API route.

### Proposed request boundary (not provisioned)
- Public site remains on the existing Pages project.
- Manager browser requests use a separately configured API origin, provisionally **manager-api.jobs-grid.co.ke**; hostname and DNS remain unapproved and unchanged until a later explicit cutover decision.
- The API accepts only HTTPS requests, validates the Supabase Auth JWT (signature, issuer, audience, expiry), then resolves an explicitly approved Manager identity-to-capability mapping. Missing mapping means deny.
- CORS allowlist is limited to the exact approved Manager UI origins; no wildcard credentialed CORS.
- Every route validates input, applies route-specific capabilities, emits structured request IDs, and returns non-sensitive errors. No service-role credential reaches the browser.
- Existing public job/application flows continue using their established Supabase Edge Functions until separately tested parity permits a later change.

### Route ownership contract
| Route family | Proposed owner | Gate |
|---|---|---|
| GET /api/health | Manager Worker | Public, minimal health only; no secrets or database detail |
| GET /api/public/jobs | Existing public workflow initially | Do not shadow until pagination and compatibility tests pass |
| POST /api/public/applications | Existing Supabase Edge Function | Preserve current validation, rate limits, CV rules and cleanup |
| /api/records | Manager Worker | Approved capability per record type; no generic destructive delete |
| /api/team | Manager Worker | Admin-only team operations; identity mapping and invitation rules required |
| /api/applications/:id/cv | Manager Worker | Reviewer/system_admin only; successful audit before short-lived URL |
| /api/applications/:id/screen | Manager Worker | Approved reviewer capability; advisory-only AI with provenance |
| /api/jobs/generate-advert | Manager Worker | Draft-only; no invented vacancy facts |
| /api/recruitment/report | Manager Worker | Complete pagination; aggregate-only output |

### Configuration contract (names only; no values)
Non-secret configuration candidates:
- **APP_ENV** — explicit preview or production.
- **ALLOWED_MANAGER_ORIGINS** — exact approved UI origins.
- **SUPABASE_URL** — destination project URL for the selected environment.
- **SUPABASE_ANON_KEY** — public project key, server-side use only if required by the chosen client flow; never treat it as authorization.
- **MANAGER_API_VERSION** — explicit API contract version.

Secret bindings, configured only after isolated staging is approved:
- **SUPABASE_SERVICE_ROLE_KEY** — only if a reviewed endpoint truly requires privileged access; prefer user-scoped JWT/RLS or narrowly scoped RPCs wherever possible.
- **MANAGER_SIGNING_SECRET** — only if a separate server-side signing function is justified; do not invent a second login/session system.
- AI provider credentials — only if the selected provider requires server-side credentials; never expose them to the browser.

No secret values belong in Git, Wrangler files, documentation, logs, screenshots, or chat. Use Cloudflare secret bindings, not plaintext vars. Preview and production credentials must be distinct. Preview must point only to isolated synthetic data; production credentials remain unset until a separately approved release gate.

### Security and operational controls
- Fail closed on missing environment, invalid JWT, absent identity mapping, unknown role, or missing route capability.
- Do not trust client-supplied role names, record ownership, source IDs, CV paths, or AI instructions embedded in uploaded documents.
- Use request-size limits, content-type and schema validation, rate limits for sensitive operations, and safe error responses.
- CV access: private bucket only, exact object ownership check, audit commit first, then short-lived signed URL. No base64 CV-content endpoint.
- Status changes and internal notes must be transactional with their audit event; an audit failure rolls back the protected action.
- Do not log JWTs, CV contents, applicant contact details, payment credentials, or secret values.
- Add health/readiness checks that reveal only service availability, not credentials, schema, record counts, or personal data.
- Use separate preview and production deployments/configuration. Preview URLs are public by default unless protected; configure Cloudflare Access before any real staff-facing preview. Do not assume preview resources are isolated unless explicitly bound to separate resources.

### Acceptance gates before any live connection
1. Owner confirms Worker versus Pages Functions and approves any cost/resource implications.
2. Isolated staging destination and separate preview credentials are available.
3. Route contract and identity/capability mapping are approved.
4. Synthetic tests pass for JWT verification, role boundaries, pagination, audit atomicity, CV access, AI safety and reporting.
5. Preview is Access-protected and contains synthetic data only.
6. Security review confirms no service-role key or private data reaches the browser/logs.
7. Production data export/import and reconciliation are completed separately with zero unexplained differences.
8. User explicitly approves production deployment and, later, traffic cutover. AppDeploy remains available for rollback until acceptance.

### Current status
- [x] Compare runtime choices against the current static Pages project and Cloudflare binding model.
- [x] Document a proposed API boundary, route ownership, environment separation and acceptance gates.
- [ ] Owner selects and approves the runtime.
- [ ] Owner approves isolated staging and any associated cost.
- [ ] Implement Worker/Functions code and synthetic tests.
- [ ] Configure preview secrets and Access protection after approval.
- [ ] Production connection, deployment and cutover remain separately gated.

Cloudflare references:
- https://developers.cloudflare.com/workers/configuration/environment-variables/
- https://developers.cloudflare.com/workers/previews/
- https://developers.cloudflare.com/pages/functions/bindings/


## Owner approval and Worker bootstrap (2026-12-28)

- [x] Owner explicitly approved the dedicated Cloudflare Worker runtime.
- [x] Added a minimal Worker entry point at `manager-api/src/index.js`.
- [x] Added Node test cases at `manager-api/test/worker.test.js` for health response, fail-closed API behavior and generic 404 handling.
- The bootstrap intentionally has **no database bindings, secrets, Supabase calls, authentication bypass, applicant access, or write operations**. All Manager API routes return HTTP 503 until the isolated staging environment and reviewed authentication/capability adapters are ready.
- The bootstrap has not been deployed. No Cloudflare Worker resource, route, custom domain, DNS record, secret, Pages setting, production database object, or AppDeploy source setting was created or changed.
- Test files have been committed, but test execution and CI evidence are still pending.
- The owner's runtime approval does not approve paid resources, production credentials, production deployment, or traffic cutover. Those remain separate gates.
