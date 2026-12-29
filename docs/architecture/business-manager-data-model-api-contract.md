# Business Manager data model and API contract (design only)

Date: 2026-12-29
Branch: `migration/business-manager-to-cloudflare`

## Status and safety

This document is an architecture proposal, not an executable migration. It does not authorize production schema changes, data export/import, Worker deployment, AppDeploy shutdown, DNS changes, or cutover. The existing AppDeploy Manager remains the rollback source. Work must remain free-only; do not provision paid resources.

The target database remains the existing Job-Grid Supabase project. Its current schema is not a drop-in copy of AppDeploy's generic records table. No source AppDeploy records, identities, invitation tokens, CVs, or payment details have been exported or reconciled.

## Existing Supabase domains — preserve

| Existing table/domain | Current responsibility | Migration rule |
|---|---|---|
| `jobs` | Curated public vacancy catalogue; UUID primary key; publication status/window; employer name stored as text | Keep as the canonical public vacancy catalogue. Do not import AppDeploy jobs blindly or overwrite curated vacancies. Every new publish must preserve source verification and expiry workflow. |
| `job_categories`, `country_options` | Reference data | Preserve existing keys and values; map source labels only through explicit reviewed lookup. |
| `candidate_applications` | Private first-party applications linked to `jobs.id`; contains contact data and private CV path | Keep private and separate from public jobs. AppDeploy application IDs remain opaque source identifiers, not UUIDs. Do not import personal data/CVs without a controlled owner-approved export and field-level reconciliation. |
| `candidate_application_notes` | Confidential internal notes, linked to application UUID and author UUID | Never import generic notes without provenance, author mapping and explicit approval. |
| `staff_roles` | Trusted Auth-user role assignments: reviewer, publisher, system_admin, source_admin, collector, auditor | Do not map AppDeploy `staff/admin` directly to these roles. No privilege escalation; identity matching and role grants require owner review. |
| `staff_job_source_verifications` | Private evidence required before vacancy publication | Preserve evidence, verifier and timestamp; a source URL alone is not proof of verification. |
| `audit_logs` | Security and business audit trail | Preserve actor/action/entity provenance. New privileged changes must write audit records atomically. |
| `job_submissions` | Separate private intake/review workflow for externally submitted vacancies | Do not merge into candidate applications or curated jobs without its existing review transition. |

## AppDeploy source records — mapping proposal

AppDeploy stores five record types in one `jobgrid_records` table. Its record IDs are opaque strings. Store the original ID exactly in a dedicated source-mapping record; never cast it to UUID, truncate it for identity, or use a public `JG-` reference as a database key.

| AppDeploy type | Source fields observed | Target treatment |
|---|---|---|
| `job` | title, subtitle, status, location, employer, salary, employmentType, description, closingDate | Candidate mapping to `jobs` only after duplicate review and explicit field conversion. `employer` maps to `jobs.employer_name` text initially; preserve source employment/status semantics through a reviewed mapping. Validate country/category, salary currency/period, HTTPS application URL, expiry, and source verification. Do not auto-publish. |
| `application` | applicantName, applicantEmail, applicantPhone, jobId, jobTitle, coverLetter, cvPath, cvFileName, status, createdAt, updatedAt, aiScreening | Separate private application mapping is required. Do not assume AppDeploy `jobId` is a Supabase UUID. Resolve it through the approved job crosswalk first. Personal data and CV objects require an owner-authorized, paginated export and privacy review. Never put CV bytes or PII in GitHub. |
| `employer` | Generic record fields; full source shape and actual records not reconciled | No existing employer table. Proposed future `manager_employers` domain only after source schema/data inventory, deduplication and ownership rules. Do not treat employer names on `jobs` as verified employer accounts. |
| `campaign` | Generic record fields; full source shape and actual records not reconciled | No existing campaign table. Proposed future `manager_campaigns` domain only after purpose, lifecycle, ownership and data fields are confirmed. |
| `payment` | Generic record fields; full source shape and actual records not reconciled | No existing payment table or verified payment processor integration. Proposed restricted financial ledger only after actual fields, reconciliation rules, currency, evidence and permissions are confirmed. Do not invent payment processing or mark payments settled from unverified records. |

### Source identity and reconciliation

A future mapping table could use:
- `source_system` (fixed value identifying the AppDeploy application),
- `source_record_type`,
- `source_record_id` (text, exact opaque ID),
- `target_table`,
- `target_id` (UUID/text matching the actual target key),
- `source_updated_at`, `imported_at`, `mapping_status`, and a non-sensitive reconciliation note.

Enforce uniqueness on (`source_system`, `source_record_type`, `source_record_id`). Do not store source payloads, CV paths, emails, phone numbers, invitation tokens or secrets in this crosswalk. The actual mapping schema is not approved or created.

Before any import: obtain a supported owner-authorized server-side paginated export; count every page; reconcile source and target totals; deduplicate; map IDs; verify file object counts/checksums without exposing file bytes; preserve private storage ACLs; run dry-run reports; obtain explicit approval for each data class. The AppDeploy runtime SDK pagination documented so far is not an external administrative export endpoint.

## Identity and authorization boundary

- Authenticate every Manager request with a verified Supabase Auth JWT.
- Derive actor ID only from the verified JWT subject. Never accept actor IDs or roles from request JSON, query strings, browser metadata or user-editable JWT metadata.
- Load trusted role assignments from `staff_roles`; apply route-specific capabilities.
- Existing observed role boundaries: application list includes reviewer/publisher/system_admin/auditor; status updates reviewer/publisher/system_admin; CV and internal notes reviewer/system_admin. Vacancy draft/review: reviewer/publisher/system_admin; publish/close: publisher/system_admin. Auditor remains read-only.
- AppDeploy `staff/admin` roles are a separate system and cannot be automatically translated to Supabase roles. `source_admin` and `collector` do not grant Manager capabilities.
- Worker-only service credentials must never reach browser code. Service-role-only RPCs are invoked only after JWT verification and capability checks.

## Proposed API contract (not implemented)

| Method and route | Capability | Contract / guardrails |
|---|---|---|
| `GET /api/health` | Public | Minimal liveness only; no secrets, env values or internal topology. |
| `GET /api/public/jobs?limit=&cursor=` | Public | Published and unexpired rows only; strict public field allowlist; deterministic cursor; never return private source evidence or applicant data. |
| `POST /api/public/applications` | Public | Validate open job and consent; bounded body; PDF/DOC/DOCX and 5 MiB Supabase policy for this existing intake only; rate limits, honeypot/abuse controls and idempotency; private bucket; delete orphaned object on DB failure. Keep distinct from AppDeploy Manager's 1 MiB upload behavior until the product owner explicitly decides parity. |
| `GET /api/applications?limit=&cursor=` | applications:read | Reviewer/publisher/system_admin/auditor; stable order `submitted_at DESC, id DESC`; bounded page; no CV path, cover letter or unnecessary contact fields in list. |
| `GET /api/applications/:id` | applications:read | Same read roles; explicit field allowlist and no-store; sensitive detail access should be auditable. |
| `POST /api/applications/:id/status` | applications:update | Reviewer/publisher/system_admin; strict status enum; atomic status + audit RPC; optimistic concurrency/idempotency policy to be defined. |
| `POST /api/applications/:id/notes` | applications:notes | Reviewer/system_admin only; 1–5000 chars; atomic note + audit RPC; never candidate-visible. |
| `POST /api/applications/:id/cv-link` | applications:cv | Reviewer/system_admin only; derive object path from DB; private bucket; 60-second signed link; audit must commit before link returned; no-store; never accept storage path or return base64. |
| `POST /api/jobs/drafts`, `PATCH /api/jobs/:id/draft` | jobs:draft | Reviewer/publisher/system_admin; strict schema and allowlist; preserve existing job UUIDs where editing; draft only. |
| `POST /api/jobs/:id/source-verification` | jobs:verify | Reviewer/publisher/system_admin; record HTTPS source, verified actor and timestamp; no publication in same unreviewed request. |
| `POST /api/jobs/:id/publish`, `POST /api/jobs/:id/close` | jobs:publish | Publisher/system_admin only; preserve verified-source prerequisite, future expiry, state transition and atomic audit. |
| `GET /api/team`, `POST /api/team/invites`, `POST /api/team/join` | team:admin / authenticated invitee | Admin-only team management; provider-controlled expiry/one-time invite semantics; redact invite tokens and never log join URLs. |
| `POST /api/ai/application-screening` | Proposed explicit screening capability | Advisory only; no automatic hiring decision; minimize/redact PII, bind text to authorized CV source, audit use, validate complete output; do not enable until provider retention/training terms are understood. |
| `POST /api/ai/recruitment-report` | Proposed report capability | Aggregate-only input; explicit coverage metadata; never send applicant rows or CV content. |
| `POST /api/ai/job-advert-draft` | Proposed jobs:draft capability | Draft only; strict output schema; no invented facts; human approval required before save/publish. |

The exact route names are proposals. Capabilities must be encoded in a central server-side policy module and tested with both allow and deny cases. Every sensitive route uses no-store, bounded request sizes, generic safe error responses and structured logs without PII, CV text, bearer tokens or invite URLs.

## Decisions still blocked

1. No owner-authorized AppDeploy data export has been completed; source counts, all pages, source storage objects and identities remain unreconciled.
2. Employer, campaign and payment field schemas and retention/permission rules remain unknown.
3. AppDeploy staff identities have not been mapped to Supabase Auth users/roles.
4. The proposed atomic application audit SQL is still a draft; no isolated PostgreSQL validation environment exists on the current free plan. Do not apply it to production.
5. No route parity, UI integration, browser security test, migration rehearsal, rollback rehearsal or end-to-end test has been completed.
6. No paid resources are authorized or available.

## Acceptance gates before any production cutover

- Owner approves source export and each data category.
- Complete source/target reconciliation, with zero unexplained missing or duplicate records.
- All IDs crosswalked without UUID coercion.
- Private CV object counts and access controls reconciled; no public bucket and no CV content in logs/AI payloads unless separately approved.
- Role mapping reviewed by owner; all deny tests pass.
- SQL migrations parse and execute in an isolated database; rollback/recovery rehearsal succeeds.
- Worker and frontend pass unit, integration, authorization, pagination, upload, abuse-control and browser tests.
- Preview environment tested using synthetic data; no production credentials in preview.
- User explicitly approves merge, production deployment, DNS changes and cutover as separate actions.


## Implemented Worker read routes (migration branch only)

As of commit `24e8fc6854afc12226379b0d1cd10427353d6161`, the migration branch contains synthetic-test-backed implementations for:
- `GET /api/applications?limit=&cursor=`
- `GET /api/applications/:id`

Both routes require the server-selected `applications:read` capability, use the Worker-only Supabase secret binding, enforce bounded upstream requests and no-store responses, and return explicit allowlisted application fields. The detail route returns one application and a `has_cv` boolean only; it does not return the private storage path, CV bytes, internal notes or role metadata. These routes have not been deployed or tested against live applicant records. Sensitive detail reads are not yet written to an atomic audit record; do not treat this as a completed production audit trail. CV access remains a separate, unimplemented `applications:cv` route.


### Internal application notes route (migration branch)

The branch also contains `POST /api/applications/:id/notes`. It accepts only a JSON object containing a single `note` string (1–5000 characters), requires the server-selected `applications:notes:write` capability, and derives the actor UUID exclusively from the verified JWT subject. The Worker calls the service-role-only `manager_staff_application_add_note` RPC; the RPC repeats the reviewer/system_admin role check and commits the note and audit row in one database transaction. The browser cannot submit an actor ID, author ID, role or storage path.

**Deployment dependency:** the RPC exists only in the un-applied draft migration `20261229000100_atomic_staff_application_audit.sql`. The Worker endpoint deliberately returns a safe service-not-ready error until that function is installed. Do not apply the draft to production: there is no isolated PostgreSQL validation environment on the current free plan. This route is implemented in code but not operational against the live database and has not been deployed.


### Atomic application status route (migration branch)

The Worker now contains `POST /api/applications/:id/status`. It accepts exactly one JSON field, `status`, and validates the same nine status values used by the current production `staff-applications` Edge Function. It requires the existing `applications:update` capability (reviewer, publisher or system_admin), derives the actor UUID from the verified JWT subject, and invokes the service-role-only `manager_staff_application_set_status` RPC. The RPC repeats the role check and commits the status change and audit event in one transaction. Auditor access is denied.

The route and its synthetic tests are migration-branch code only. The RPC remains in the un-applied draft migration; until it is validated and installed in an isolated database, the route safely returns a service-not-ready response. No production migration, data update, deployment or cutover has occurred.


### Candidate CV link route (migration branch)

The Worker now contains `POST /api/applications/:id/cv-link`. Only verified reviewers and system admins can use it. The Worker derives the application UUID from the route, looks up `cv_storage_path` itself, and never accepts a storage path from the browser. It signs a link in the private `candidate-cvs` bucket for 60 seconds, validates that the returned URL remains on the configured Supabase origin, then inserts a `candidate_cv_accessed` audit event. The link is returned only after the audit insert succeeds; failures return no link. Responses are no-store and the endpoint does not return CV bytes.

Synthetic tests cover role denial, missing/unsafe paths, short expiry and audit failure. This is branch-only code and has not been exercised against a live CV or deployed. Production storage permissions and audit behavior still require isolated integration validation before cutover.


### Atomic audited application detail read (migration branch)

The detail endpoint now calls `manager_staff_application_read_detail` instead of directly selecting applicant rows. The draft SECURITY DEFINER RPC checks that the verified actor has a trusted read role (reviewer, publisher, system_admin or auditor), selects an explicit allowlist of application fields, and inserts `candidate_application_detail_viewed` into `audit_logs` in the same database transaction. It returns only the allowlisted JSON object and a `has_cv` flag; it never returns the storage path. If the audit insert fails, the transaction fails and no application detail is returned.

The Worker supplies the actor UUID from the verified JWT subject, calls the RPC with its server-only key, applies no-store headers and fails closed if the RPC is missing or malformed. Synthetic tests now assert the RPC call and safe failure behavior.

**Deployment dependency:** this RPC is appended to the same draft SQL migration as the status and notes RPCs. It has not been parsed/executed in an isolated database and must not be applied to the live Free-plan production project. No production applicant data was read or changed.


### Atomic audited application-list pagination (migration branch)

The Worker list route now calls the draft manager_staff_application_list_page RPC rather than selecting applicant rows directly. The RPC repeats the trusted read-role check, enforces a maximum page size of 50, applies the stable (submitted_at DESC, id DESC) keyset order, returns only allowlisted application fields plus has_cv, and writes one candidate_application_list_viewed audit event in the same transaction. Audit details contain only page size, returned count and whether another page exists; they contain no applicant data or raw cursor. The Worker validates the opaque cursor, derives the actor UUID from the verified JWT, and creates the next cursor from the final returned row.

The RPC is part of the un-applied draft migration. Unit tests use synthetic responses and static SQL assertions only; they do not execute PostgreSQL or prove there are no page-boundary omissions/duplicates against a real database. The current branch has not been deployed, and no production records or database objects have been accessed or changed. Isolated SQL execution and integration tests remain mandatory before operational use.
