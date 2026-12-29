


## Complete AppDeploy Manager API inventory and migration risk review (2026-12-29)

- Reviewed all 540 lines of the stored production `backend/index.ts` snapshot (`1798393324617`) and the frontend API call sites in `src/App.tsx` and `src/PublicJobs.tsx`. This is static source review, not a live endpoint penetration test. No applicant rows, CVs, team members or payment records were accessed.

### Existing route inventory

| Route | Current access | Current behavior and migration note |
|---|---|---|
| `GET /api/health` | Public | Basic health response. Replacement health route should expose no secrets or internal configuration. |
| `GET /api/public/jobs` | Public | Reads one page of up to 100 records, filters open jobs in memory, returns no cursor. It may omit older active jobs when the table exceeds one page. |
| `POST /api/public/applications` | Public | Validates name/email/phone, checks job is open, accepts PDF/DOC/DOCX up to 1 MiB, stores CV privately, creates application and deletes uploaded CV if record creation fails. No rate limit, honeypot or idempotency protection is visible in this handler. Preserve cleanup and add abuse controls before public cutover. |
| `GET /api/records` | Any signed-in `staff` | Reads one page of up to 100 mixed record types and returns raw records plus nextToken. The response does not remove `cvPath`, applicant email/phone or cover letter from application records. This is a high-priority privacy issue: every staff member allowed by this middleware can receive fields not needed by every Manager screen. Replacement must split resource routes and use field allowlists, role-specific permissions and pagination. |
| `GET /api/applications/:id/cv` | Any signed-in `staff` | Looks up CV path server-side and returns a storage URL. The inspected handler does not explicitly set link expiry, audit access, or no-store response headers. Do not assume the URL is short-lived; confirm SDK semantics and replace with narrowly authorized, audited short-lived links. |
| `GET /api/applications/:id/cv-content` | Any signed-in `staff` | Reads private CV bytes and returns base64 in JSON. Avoid reproducing this endpoint; use audited short-lived access and browser viewing/download instead. |
| `POST /api/applications/:id/screen` | Any signed-in `staff` | Sends manually supplied CV text to AI and saves screening result. See the separate AI review above for data minimization, role, audit and validation gaps. |
| `POST /api/recruitment/report` | Any signed-in `staff` | Sends aggregate metrics from one page (up to 100 mixed records) to AI; report may be incomplete. |
| `POST /api/jobs/generate-advert` | Any signed-in `staff` | Returns a structured draft; it does not publish. See separate AI review for incomplete output validation. |
| `POST /api/records` | Any signed-in `staff` | Creates any of five record types: job, employer, application, campaign or payment. It accepts broad type-specific fields only for job/payment and has no explicit per-type capability check. |
| `PUT /api/records/:id` | Any signed-in `staff` | Updates title/subtitle/status and selected job/payment fields. It does not validate that the existing record's type matches the supplied type before applying a patch; it does not show a type-specific permission check or audit event. |
| `DELETE /api/records/:id` | Any signed-in `staff` | Deletes any record type without an explicit type-specific capability, confirmation policy, or audit event. Define safe deletion/retention rules before porting. |
| `GET /api/team` | Admin only | Lists team roles. Preserve admin-only access; never export invitation tokens or credentials. |
| `POST /api/team/invite` | Admin only | Invites staff/admin and may return a join URL when email is not sent. Treat join URLs as bearer secrets; do not log or expose them unnecessarily. |
| `POST /api/team/join` | Signed-in user | Accepts invitation code. Preserve authentication and one-time/expiry validation through the trusted roles provider; never store invitation codes in GitHub or migration exports. |

### Confirmed cross-cutting risks

- **Over-broad record access:** `GET /api/records` returns mixed records without field redaction. The response includes CV storage paths and applicant contact/cover-letter fields in application records. A replacement must not return one generic unfiltered table to every staff role.
- **Over-broad write permissions:** create, update and delete all use generic `staff` middleware. The source does not implement the more granular reviewer/publisher/system-admin/auditor model found in the separate Supabase Job-Grid project. Do not map these role systems together or assume AppDeploy roles equal Supabase roles.
- **CV exposure:** a base64 CV-content route exists and the UI uses it for text extraction. Do not migrate that route. The separate CV URL handler has no explicit expiry/audit/no-store controls visible in the inspected source.
- **Incomplete pagination:** public jobs and Manager records each read one bounded page of 100. Manager records returns a nextToken but the frontend call shown does not request subsequent pages. Reports also use one page. Implement server-controlled cursor pagination and prove no records are omitted before calling any view complete.
- **Public application abuse:** no rate limiting, honeypot or duplicate/idempotency guard is visible in the inspected submission handler. Preserve input validation and private storage, and add layered abuse protection before enabling a public replacement endpoint.
- **Missing visible audit trail:** generic record create/update/delete and CV URL access have no explicit audit writes in the inspected route handlers. Define and test audit events for sensitive reads and all privileged writes.
- **Mixed data model:** one AppDeploy table stores jobs, employers, applications, campaigns and payments. This is not a direct match to the existing Supabase schema, which has curated jobs and separate candidate application, notes, staff roles, source-verification and audit tables, but no employer/campaign/payment tables. Do not bulk-copy mixed AppDeploy rows into the curated jobs or applicant tables without a reviewed mapping and owner-approved export.
- **No realtime frontend dependency found:** the inspected frontend source has no direct WebSocket/realtime subscription call. Do not provision realtime solely because an older source module contains subscription helpers; confirm whether another screen or external consumer depends on it before retiring it.

### Recommended replacement route boundaries (design only; not implemented)

1. Public read: `GET /api/public/jobs` with stable pagination and a strict public field allowlist.
2. Public write: `POST /api/public/applications` with server-side open-job validation, file type/size checks, private object storage, rate limiting, abuse controls, idempotency strategy and orphan cleanup.
3. Applications: separate paginated list, detail, status transition and internal-note routes with explicit capabilities; remove CV storage paths and unnecessary personal fields from list responses.
4. CV: one narrow access route that derives the path from the application ID server-side, checks the exact role, writes an audit event before releasing a short-lived signed URL, and never returns base64.
5. Jobs: separate draft create/update, source verification, publish/close transitions; preserve source-verification and expiry rules from the existing Supabase production workflow.
6. Employers, campaigns and payments: separate schemas and permissions only after the AppDeploy data inventory and mapping are reconciled. Payments should be treated as financial records with restricted read/write and audit controls; do not invent payment-provider processing.
7. Team: list/invite/join with admin checks and provider-managed invitation expiry/one-time semantics.
8. AI: keep CV screening advisory with explicit permission, minimization and audit; keep aggregate reports aggregate-only; keep advert generation draft-only and fully validate output.
9. Operations: add no-store headers to sensitive responses, bounded request/response sizes, structured non-PII logs, stable cursors, consistent error handling and automated route-level allow/deny tests.

- This is a source inventory and target architecture only. No Worker route was implemented or enabled; no AppDeploy source/configuration, data, storage, team, or AI settings were changed; no Supabase schema/function/policy/role/secret was changed; no Cloudflare resource, DNS, deployment, merge or cutover occurred.
