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
- [ ] Inspect existing Job-Grid Cloudflare and database/auth configuration; select compatible target services.
- [ ] Implement the manager frontend and API without AppDeploy runtime dependencies.
- [ ] Build secure data export/import tooling and reconcile record counts, ownership, and CV object checksums before cutover.
- [ ] Add migration-specific tests and run CI.
- [ ] Deploy only to a non-production preview and verify mobile/desktop, auth, role boundaries, job CRUD, application/CV flow, AI workflows, and reports.
- [ ] Obtain explicit approval for production cutover.
- [ ] Cut over and retain AppDeploy rollback access until post-cutover reconciliation succeeds.

## Important unresolved dependencies
- AppDeploy data export capability and a verified export of existing production records/CV objects have not yet been established.
- AppDeploy account/auth identities and staff-role migration require a secure identity-mapping plan; passwords must never be exported.
- Destination database, authentication provider, private object storage and AI provider credentials must be confirmed from the existing Job-Grid infrastructure, not guessed.
- The existing Cloudflare Pages project configuration and routing must be reviewed before deciding how /manager and public API routes are hosted.
