# Job-Grid Business Manager migration

## Goal

Replace the separate AppDeploy Business Manager with a native, first-party Job-Grid workspace at `/business`. Production must operate using GitHub as source of truth, Cloudflare Pages/Workers for hosting and routing, and the existing Job-Grid Supabase project for authentication, PostgreSQL and private file storage. AppDeploy is a temporary source only.

## Source inventory

The AppDeploy app currently stores records in `jobgrid_records` with record types `job`, `employer`, `application`, `campaign` and `payment`. Application CVs are in private AppDeploy Storage under `private-applications/`. Application records can include `aiScreening` output and related metadata. Staff roles are managed separately by AppDeploy Roles and include `staff` and `admin`.

Source features identified in the AppDeploy UI/API:
- Dashboard and recent activity
- Job adverts and employer records
- Candidate applications and private CV access
- Evidence-based AI screening
- Recruitment reports
- AI job advert drafting
- Advertising campaigns
- Payment records
- Staff roles and invitation links

## Destination mapping (design only; no production schema/data change)

| AppDeploy source | Job-Grid destination | Migration rule |
|---|---|---|
| job records | `jobs` | Map only after checking all required destination columns and publication workflow. Preserve source ID and original status. |
| employer records | `employer_organizations` and `employer_contacts` | Private CRM tables; company PII is kept out of public job rows. RLS is enabled and browser access is revoked. |
| application records | `candidate_applications` or a dedicated legacy import table | Map candidate fields, status and job reference; preserve original payload and source ID. Do not force incompatible fields into existing columns. |
| CV files | private `candidate-cvs` Storage bucket | Copy bytes, verify size/type/checksum, retain private ACL and source path mapping. |
| AI screening | dedicated screening record or JSON field with audit metadata | Preserve full source result and timestamp; AI output is advisory only. |
| campaigns | new campaign and delivery model | Rebuild AppDeploy-specific scheduling/AI capabilities natively. |
| payments | private payment ledger | Import as historical records only; do not claim provider settlement or recreate credentials. |
| staff and invites | existing `staff_roles` plus explicit invite workflow | Never automatically elevate AppDeploy admins to system_admin; map and approve identities individually. |

## Employer CRM foundation added to PR #107

A reviewed migration file now defines four private tables without applying them to production:

- `employer_organizations`: company identity, location and verification state.
- `employer_memberships`: organisation-scoped owner/admin/recruiter/viewer membership.
- `employer_contacts`: private contact names, email addresses and phone numbers.
- `employer_job_links`: private association between an employer and a Job-Grid vacancy.

All four tables enable RLS, revoke direct access from `anon` and `authenticated`, and grant table access only to `service_role`. Membership roles are separate from Job-Grid staff roles. A trusted Edge Function now exists at `supabase/functions/business-manager/index.ts`. It validates the Supabase access token server-side, checks staff roles or active employer memberships, limits employer queries to the caller's own organisation IDs, bounds list pagination, returns no-store responses, and audits private contact reads without copying contact PII into audit details. Its POST actions support organisation registration and contact create/update through the atomic RPCs described below. The function cannot operate until the migrations are separately approved and applied. No existing jobs, applications or submissions are modified by these migrations.

## Atomic employer CRM mutations added to PR #107

A second PR-only migration adds two service-role-only database RPCs:

- `employer_register_organization`: validates company details, creates the organisation and its initial active owner membership, then writes an audit event in the same transaction.
- `employer_contact_save`: requires an active owner/admin/recruiter membership in that exact organisation, creates or updates a contact, maintains the one-primary-contact rule and writes an audit event in the same transaction.

The RPCs revoke execution from public, anon and authenticated roles. The trusted Edge Function must still authenticate the caller and pass the verified user ID; browser clients cannot invoke these RPCs directly. The Edge Function accepts only `register_organisation` and `save_contact` POST actions, caps request bodies at 16 KB, validates inputs, derives actor identity from the verified Supabase session, and checks active owner/admin/recruiter membership before contact writes. Staff reviewer/auditor roles do not grant employer contact-write permission. Database RPCs perform the writes and audit events atomically. A third PR-only migration adds `employer_membership_manage` for role changes and activation, suspension or revocation. It requires an active owner/admin membership, reserves owner/admin role changes for owners, serializes owner-count checks, prevents removing the final active owner, and writes an audit event in the same transaction. The Edge Function exposes this only through a validated `manage_membership` action. A fourth PR-only migration adds employer invitations with a seven-day expiry, organisation-scoped owner/admin authorization, role-escalation restrictions, pending membership creation, and acceptance only by the invited Supabase user after email verification. The invitation email redirects to a dedicated noindex acceptance page; the browser cannot directly activate membership. The Edge Function sends the invite through Supabase Auth and records the returned user ID before acceptance. Sending email and committing the membership are separate external/database operations: if email delivery succeeds but finalization fails, the API reports that no access was granted and administrator reconciliation is required. The invite flow currently handles new Supabase invitations; already-registered accounts need a separate authenticated invitation-notification flow. None of the four migrations has been applied to production.

## Required migration safeguards

1. Export using paginated source reads and paginated storage listings. Never rely on the first 100 records.
2. Keep a source-to-destination ID map and make every import idempotent.
3. Store a checkpoint per completed page and record type.
4. Preserve source records and files until destination reconciliation is signed off.
5. Do not log candidate names, emails, phone numbers, CV text or file contents.
6. Keep CVs private; issue short-lived signed URLs only after server-side role checks and audit logging.
7. Validate MIME type, extension, size and file checksum after transfer.
8. Reconcile counts by type, source IDs, CV count, missing files, duplicates and failed records.
9. Keep AppDeploy online as rollback until the new workspace passes end-to-end verification.
10. Do not run production migrations, import records, change DNS, deploy or disable AppDeploy as part of this foundation PR.

## Current foundation

The `/business` route is a restricted entry point using the existing Supabase staff session and server-verified staff roles. It links to current first-party Job-Grid job, employer-submission and application review workflows. The remaining AppDeploy-only features are clearly marked as not yet migrated; no fake or incomplete controls are presented as operational.

## Employer team workspace added to PR #107

A separate `/employer` route now provides an employer-facing team workspace. It authenticates with the existing Supabase session, lists only organisations where the user has an active membership, and restricts team administration to active owners and admins. It displays member email, role and status, supports role and access changes through the existing server-side membership RPC, and sends invitations through the server-side invitation action. Invitation status and expiry are shown separately. The browser never writes membership or invitation tables directly. The staff-only `/business` route remains separate. The team-list API retrieves account emails through the server-side Supabase Auth admin API and returns no-store responses. The UI is source-level tested; runtime verification against a disposable Supabase project remains required.

## Employer organisation and contact workspace added to PR #107

The employer workspace now supports first-time organisation registration through the server-side `register_organisation` action, which creates the organisation and initial owner membership atomically. Existing members can view their organisation profile and private contacts. Active owners, admins and recruiters can create or update contacts through the server-side `save_contact` action; viewers remain read-only. Contact reads continue to be audited before private details are returned. The browser never writes employer tables directly. Organisation and contact UI is covered by source-level tests; disposable Supabase runtime tests remain outstanding.

## Employer linked-jobs view added to PR #107

The employer workspace now shows the organisation's existing `employer_job_links` as a read-only list containing the Job-Grid job ID, relationship status and linked date. It does not expose applicant data and does not grant employers job-editing or publishing permissions. Job publication continues through the existing staff review and publisher workflow. Source-level tests cover the display and verify that no employer publish/update action is exposed.

The linked-jobs API query is explicitly scoped by the selected employer ID and returns only the relationship ID, Job-Grid job ID, relationship status and creation date. It does not join candidate applications or return applicant contact details or CV paths. The employer workspace currently displays the latest 100 links; larger employer histories need a paginated UI before this section is treated as a complete job-history view.

## Next implementation slices

1. Add runtime integration tests against a disposable Supabase project for registration, contact writes, tenant isolation and audit rollback.
2. Add private employer, campaign, payment-ledger and AI screening data models after schema and RLS review.
3. Build the full dashboard, employer CRM, campaign, payment and team workflows.
4. Build a paginated, resumable source export and secure import pipeline for records and CVs.
5. Test reconciliation, permissions, audit trails and recovery before a separately approved production migration.
