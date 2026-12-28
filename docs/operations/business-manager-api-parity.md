# Job-Grid Business Manager API parity matrix

**Scope:** source-app route inventory for the Job-Grid Business Manager migration.
**Source:** AppDeploy production source snapshot `1798393324617`, inspected 2026-12-28.
**Destination:** GitHub branch `migration/business-manager-to-cloudflare`.
**Status:** design/audit only. No production API, database, storage, identity, or DNS changes.

## Source API routes

| Source route | Access in source | Purpose and payload behavior | Migration requirement |
|---|---|---|---|
| `GET /api/health` | Public | Service health response | Recreate as a non-sensitive readiness endpoint. Do not expose secrets or internal configuration. |
| `GET /api/public/jobs` | Public | Lists active, unexpired job records from the AppDeploy `jobgrid_records` table; current implementation reads one page of up to 100. | Public catalogue must be sourced from an approved destination dataset. Paginate fully; do not merge imported adverts into the curated public `jobs` table without explicit matching/review. |
| `POST /api/public/applications` | Public | Validates applicant name/email/phone and open job; accepts PDF/DOC/DOCX CV up to 1 MiB; writes CV to private storage before inserting application record; deletes uploaded CV if record creation fails; returns legacy `JG-` reference. | Preserve validation, rate-limit/origin/honeypot protections where appropriate, private CV handling, cleanup on failed insert, and legacy reference mapping. Never expose applicant/CV data publicly. |
| `GET /api/records` | Authenticated source role `staff` | Lists business records and returns a continuation token; page size 100. | Require server-verified identity and explicit capability checks. Consume every page for migration/export. |
| `POST /api/records` | `staff` | Creates job, employer, application, campaign, or payment record. | Define record-family-specific validation and permissions. Do not map all five types into existing public catalogue/application tables. |
| `PUT /api/records/:id` | `staff` | Updates record fields; job/payment fields are type-specific. | Preserve immutable source ID mapping and audit every sensitive mutation. Restrict payment and application changes separately. |
| `DELETE /api/records/:id` | `staff` | Deletes a business record. | Do not reproduce as unrestricted hard delete. Prefer a reviewed, audited archival/deactivation workflow; confirm retention obligations first. |
| `GET /api/applications/:id/cv` | `staff` | Returns a storage-signed URL and filename for a private CV. | Use existing Job-Grid reviewer/system-admin CV authorization and short-lived signed URL pattern; log successful access before returning the URL. |
| `GET /api/applications/:id/cv-content` | `staff` | Returns CV bytes as base64 in JSON. | Do not reproduce this base64 endpoint. Use a short-lived authorized download URL or streamed private response; never log or cache CV contents. |
| `POST /api/applications/:id/screen` | `staff` | Accepts extracted CV text (minimum 80 chars, max 20,000); compares job-related evidence only; saves advisory AI screening result. | Human decision only. Treat CV as untrusted input, exclude protected/personal traits, preserve evidence and caveats, and ensure screening output cannot auto-reject or rank applicants. Require an authorized role and audit event. |
| `POST /api/recruitment/report` | `staff` | Builds aggregate recruitment metrics from one page of up to 100 records and generates operational insights. | Paginate to complete coverage, disclose coverage, keep AI input aggregate-only, and avoid unsupported conclusions or applicant-level personal data. |
| `POST /api/jobs/generate-advert` | `staff` | Generates a draft from supplied vacancy notes; missing facts must remain blank and draft requires human review. | Preserve source-grounded drafting and human approval before publication. |
| `GET /api/team` | Authenticated source role `admin` | Lists team members/roles. | Do not expose invitation tokens/codes. Map identities only after owner-approved role reconciliation. |
| `POST /api/team/invite` | `admin` | Invites an email as `staff` or `admin`; may return a join URL if email delivery is unavailable. | Never migrate or log invite codes/tokens. Require an approved mapping to existing Supabase roles and an auditable invitation flow. |
| `POST /api/team/join` | Authenticated user | Accepts an invitation code and joins the source team. | Do not copy outstanding invitation codes. Reissue invitations through the destination identity system after owner approval. |

## Important source implementation observations

1. Source authorization is coarse: `staff` protects records, CVs, AI screening, and reports; `admin` protects team listing and invitations. The destination already has narrower action-specific roles. Do not translate source `admin` directly to `system_admin`.
2. Source `GET /api/records` exposes a continuation token, but public jobs and recruitment report currently inspect only one page. Migration and replacement reporting must paginate until completion.
3. The source CV-content endpoint returns base64. This is not an acceptable destination pattern for applicant documents.
4. Source application creation uploads the CV first and deletes it if record creation fails. Preserve this compensation behavior in any replacement.
5. Source records include five distinct types: `job`, `employer`, `application`, `campaign`, and `payment`. The current Job-Grid database has no dedicated employer, campaign, or payment tables; do not force-fit them into unrelated tables.
6. Source screening and advert generation are AI-assisted drafts/reviews, not employment decisions or automatic publication.
7. Source route code does not establish that AppDeploy users, passwords, invitations, records, or CV objects have been exported. A source-code snapshot is not a data migration.

## Destination authorization boundary

The existing Job-Grid Supabase Edge Functions remain the current authorization reference:
- Application list/read: reviewer, publisher, system_admin, auditor.
- Application status changes: reviewer, publisher, system_admin.
- CV access/internal notes: reviewer, system_admin.
- Job publishing/closing: publisher, system_admin.
- Auditor is read-only.

These existing capabilities are **not** an approved mapping of AppDeploy Manager identities. Until the owner approves identity/role mapping, deny migrated Manager access rather than grant elevated roles. The Manager must use Supabase Auth and server-side JWT/role verification; browser code must never receive service-role credentials.

## Acceptance gates before cutover

- [ ] Owner-approved mapping of source users to existing Supabase Auth identities and destination capabilities.
- [ ] Verified complete source record export, with per-type counts and immutable source IDs.
- [ ] Verified private CV export/import with byte counts and SHA-256 checksums; no CVs in GitHub or test fixtures.
- [ ] Isolated destination staging environment and private storage; production database is not a staging area.
- [ ] Idempotent import manifest and source-to-destination mapping; no guessed matches or automatic promotion to public jobs.
- [ ] Route-level authorization tests for each capability, including denied roles.
- [ ] Atomic state-change plus audit behavior for application status and internal notes.
- [ ] Complete pagination tests for records, public jobs, and reports.
- [ ] CV access audit, short-lived URL, private-cache controls, and failed-upload cleanup tests.
- [ ] Synthetic-data integration tests and mobile/desktop manager QA.
- [ ] Explicit owner approval for production cutover. Keep AppDeploy live as rollback until verification is complete.

## Current decision

Continue with source-independent design and synthetic-data tests only. No staging project has been created; no production database/schema/storage/auth/DNS changes have been made; no AppDeploy data has been imported; and no PR, merge, or deployment has been performed.
