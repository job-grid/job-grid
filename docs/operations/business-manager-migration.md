

## Manager Worker CI and configuration (2026-12-28)

- [x] Added `manager-api/wrangler.toml` with the dedicated Worker name, entry point and compatibility date. It has no routes, custom domains, bindings, variables or secrets; `workers_dev = false` keeps it from being exposed through a public workers.dev hostname.
- [x] Added `.github/workflows/manager-worker-tests.yml`, a non-deploying workflow scoped to pushes and pull requests targeting `migration/business-manager-to-cloudflare`, plus manual dispatch.
- [x] GitHub Actions run [52288704129](https://github.com/job-grid/job-grid/actions/runs/52288704129) completed successfully for commit `fbdeca4250d70af15d1037590ee84c43045ab771`.
- [x] Confirmed all workflow steps succeeded: checkout, Node 22 setup, `npm ci`, repository tests (`npm test`), lint (`npm run lint`), and syntax checks (`npm run typecheck`).
- This is bootstrap/configuration CI only. It does not validate live Supabase authentication, Manager roles, CV access, data migration, or production behavior. The Worker has not been deployed and no Cloudflare resource, secret, route, DNS, Pages setting, database or AppDeploy setting was changed.
- [ ] Next gate: select an isolated staging destination and review any cost before provisioning. Keep all preview credentials and data synthetic and separate from production.


## Free synthetic authentication hardening (2026-12-28)

- Added a dependency-free Worker JWT verifier for asymmetric RS256 and ES256 signatures using Web Crypto and a supplied JWKS document.
- Verification fails closed for missing configuration, unknown signing keys, invalid signatures, unsigned/HS256 tokens, malformed credentials, wrong issuer/audience, invalid subject, expiry and not-before claims.
- Added explicit capabilities for reviewer, publisher, system_admin and auditor. JWT role claims are not authorization grants; the caller must load trusted role assignments after token verification.
- Added synthetic cryptographic tests using generated test keys and fictional identities. No Supabase connection, live JWKS, production role lookup, applicant records or CVs are accessed.
- This helper is not yet wired into the Worker routes. JWKS refresh/cache and trusted database role lookup remain required before any preview auth route is enabled.
- No paid resources, secrets, production database changes, DNS changes, AppDeploy changes, deployment, merge or cutover were performed.


## Narrow Supabase role-store adapter (2026-12-28)

- Added `manager-api/src/supabase-role-store.js`, a server-only PostgREST adapter that reads only `staff_roles.role` filtered by the authenticated subject's `user_id`.
- The adapter validates HTTPS Supabase project URLs and accepts only the newer `sb_secret_` API key format. It sends that key only as the `apikey` header and never adds a browser-facing or user-controlled role path.
- Supabase's current key-migration guidance says secret keys are for trusted backend environments, bypass RLS, and must never be exposed in browser code or source control. It also documents the transition from legacy `service_role` keys to secret keys. This adapter intentionally does not accept legacy JWT-style keys; availability of a new secret key must be confirmed before wiring it into a Worker environment.
- Added synthetic tests for the exact table/column/filter, parameter encoding, invalid configuration, rejected HTTP responses, malformed response bodies and network failures.
- The adapter is not wired into `manager-api/src/index.js`, has no configured secret, and has not contacted Supabase. No production query, role change, policy, RPC, migration or database permission change was made.
- GitHub Actions run for commit `077abbce909204009a119c7e52458ab7266ba54f` is pending at the time of this update; do not treat the new adapter tests as passed until the run completes.
- Documentation reviewed: Supabase guide “Migrating to publishable and secret API keys” (https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys).


## Composed Manager request authorization (2026-12-28)

- Added `manager-api/src/manager-auth.js` to compose strict Bearer parsing, asymmetric JWT verification through the trusted JWKS resolver, and the trusted staff-role capability check.
- Route code must supply the required capability as a server-side constant. Browser-supplied role metadata and requested role names do not grant access.
- Missing configuration, malformed credentials, invalid JWT/JWKS, role lookup failures and unknown roles all deny access.
- Added synthetic end-to-end tests with generated test keys, fictional identities and mock role records.
- This is a tested authorization helper only. It is not connected to Worker routes or live Supabase. No secrets, production data, database changes or deployments were involved.
- GitHub Actions for the latest helper/test commits must complete successfully before this layer is considered validated.


## Worker environment auth factory (2026-12-28)

- Added `manager-api/src/manager-auth-env.js` to construct the JWKS resolver and narrowly scoped role store from trusted Worker environment values.
- Requires `SUPABASE_URL` and `SUPABASE_SECRET_KEY`; the latter must be configured only as a Cloudflare Worker secret after explicit approval. No secret was configured or supplied.
- Construction performs no network requests. JWKS and role lookup occur only when a route calls the returned authorization function.
- Added synthetic tests for missing/invalid configuration and proof that construction and unauthenticated requests do not initiate network access.
- This factory is not yet wired to any route. Worker deployment remains disabled and `workers_dev = false`. No live database access, secret creation, paid resource, DNS, merge or production deployment occurred.


## Read-only staff session route and CI (2026-12-28)

- Added `GET /api/staff/session`, which requires a verified JWT and a trusted database role with the server-selected `applications:read` capability.
- Successful response contains only `authenticated`, `staff` and the approved role names. It does not return applicant records, CVs, profile fields or write capabilities.
- Non-GET requests are rejected. Missing Worker auth configuration returns 503; missing/invalid credentials return 401; a verified identity without the required staff capability returns 403. Other Manager API routes remain disabled.
- Worker handler now supports dependency injection so route allow/deny behavior can be tested with fictional principals and mock auth adapters.
- GitHub Actions run #23 passed repository tests, lint and syntax checks for the initial route.
- The route is not deployed. No Supabase secret is configured; no live JWT/JWKS or role lookup has been executed. The next test layer uses synthetic dependencies only.


## Manager authentication response bounds and method restrictions (2026-12-29)

- Supabase staff-role lookups now have a five-second abort timeout, reject redirects and responses above 16 KiB, and reject more than 32 returned role rows.
- JWKS retrieval now rejects redirects and responses above 64 KiB. Both authentication response readers enforce byte limits while streaming and cancel oversized response bodies immediately.
- Added synthetic tests for timeout cancellation, oversized role/JWKS streams and health endpoint method restrictions.
- The bootstrap health endpoint now explicitly permits GET only; other methods receive 405 with `Allow: GET`.
- CI run #42 passed repository tests, lint and syntax checks for streamed response bounds. The subsequent health method restriction tests are pending their own CI run.
- These changes are limited to the migration branch. No live Supabase requests, production data, secrets, paid resources, database changes, Worker deployment, DNS changes, merge or AppDeploy cutover occurred.


## Strict Worker authorization result validation (2026-12-29)

- The staff session route now requires `allowed === true`, a non-empty verified subject, and a non-empty list containing only explicitly approved Manager roles before returning staff access.
- Truthy strings, empty role lists, unknown roles and malformed role entries are denied.
- Added synthetic route tests for malformed authorization results and missing subjects.
- No live role lookup, production database change, secret configuration, deployment, merge or cutover was performed.


## Production staff-role parity review (2026-12-29)

- Re-read the active production `staff-applications` and `staff-jobs` Edge Function source from the Job-Grid Supabase project (read-only).
- `staff-applications`: reviewer, publisher, system_admin and auditor can list applications; only reviewer, publisher and system_admin can change status; only reviewer and system_admin can access CV links or add internal notes.
- `staff-jobs`: reviewer, publisher and system_admin can read the vacancy workspace, save drafts and verify sources; only publisher and system_admin can publish, bulk-publish or close vacancies. Auditor is not accepted by this endpoint.
- Corrected the Worker capability map so auditor has application-read and audit-read only; auditor no longer receives `jobs:drafts:read`. Added a synthetic assertion for that denial.
- Existing production `staff-applications` currently attempts status-change and note audit inserts without checking their errors. This remains a known audit-integrity defect in the source function and must be addressed through a separately reviewed atomic change before claiming full parity. No production function was modified.
- The existing staff role table contains role names but the reviewed function code does not check an active/deactivated flag. Do not invent one; inspect any separate account suspension mechanism before implementing staff deactivation.
- No live applicant data or CVs were retrieved. No production database, Edge Function, policy, role, secret, DNS, deployment or AppDeploy setting was changed.


## Production vacancy RPC and database privilege review (2026-12-29)

- Read the live definitions of `staff_vacancy_save_draft` and `staff_vacancy_transition` from the Job-Grid database using metadata-only SQL. Both are `SECURITY DEFINER` functions with an empty `search_path` and perform vacancy, source-verification and audit writes in one database transaction.
- The RPCs accept `p_actor_id` as an argument and do not independently authenticate that actor or check their staff role. Production `staff-jobs` currently protects calls by verifying the bearer token with Supabase Auth, loading `staff_roles` for that verified user, enforcing reviewer/publisher/system_admin action rules, and then calling the RPC with that verified user ID.
- Confirmed both RPCs are executable by `service_role` and not executable by `anon`, `authenticated` or `authenticator`. The `staff_roles` table grants inspected in the same read-only review were present for `service_role` only among those client roles.
- **Required Worker rule:** never expose these RPCs directly to a browser and never accept `p_actor_id` from request JSON. The Worker must verify the JWT, derive the subject from the verified token, fetch trusted staff roles, check the exact action capability, and pass only that verified subject as actor ID. Keep the service secret server-side only.
- The draft-save RPC resets source evidence to `unverified`; the separate verification RPC records the verifier and timestamp; publish requires verified evidence and a future expiry. These workflow invariants must be retained in any Manager API implementation.
- This was a read-only production metadata review. No RPC, grant, policy, table, row, secret or function was changed. No live applicant or CV data was read.


## Staff-role and audit schema constraints (2026-12-29)

- Read-only schema inspection confirmed `staff_roles` uses `(user_id, role)` as its primary key, references `auth.users`, and permits exactly `system_admin`, `source_admin`, `collector`, `reviewer`, `publisher`, and `auditor`.
- The Manager Worker intentionally recognizes only `reviewer`, `publisher`, `system_admin`, and `auditor`. `source_admin` and `collector` are valid production roles for other workflows, but they must not accidentally gain Manager capabilities. The current role-store adapter rejects unknown-to-Manager role rows, failing closed; if a person has both a Manager role and one of these other roles, this behavior will deny the whole lookup. Decide and test whether to safely ignore unrelated roles or maintain a strict deny policy before enabling staff sessions.
- `audit_logs` requires an object-valued `details`, bounded non-empty `action` and `entity_type`, and references `auth.users` with `ON DELETE SET NULL`. `candidate_application_notes` requires a 1–5000 character note and restrictive foreign keys to the application and author.
- `staff_roles` has no active/deactivated column. Role removal is the only status signal visible in this table; account suspension/deactivation needs separate verification before implementing a staff deactivation feature.
- These were read-only metadata queries. No role assignments, applicant records, notes, audit entries, functions, grants or schema were changed.


## Mixed production staff roles compatibility fix (2026-12-29)

- Production `staff_roles` includes `source_admin` and `collector` for separate workflows. The Manager role loader now ignores only these two explicitly known non-Manager roles while continuing to reject malformed rows and any unknown role value.
- A user with only `source_admin`/`collector` still receives no Manager capabilities. A user with a valid Manager role plus one of these known unrelated roles can now be evaluated using only the Manager role. This does not broaden the capability map.
- Added synthetic tests for mixed-role access and for unrelated roles alone remaining denied. CI must pass before treating this compatibility correction as validated.
- No production data or permissions were changed; this is migration-branch code only.


## Atomic staff-application audit RPC draft (2026-12-29)

- Added a migration draft defining separate status-change and internal-note RPCs. Each performs the business write and corresponding audit_logs insert in one PostgreSQL transaction; if the audit insert fails, the business write rolls back.
- Both functions use SECURITY DEFINER with an empty search_path, fully qualified object names, and explicit role checks. Status changes require reviewer, publisher or system_admin. Internal notes require reviewer or system_admin.
- Both functions are revoked from PUBLIC, anon and authenticated; execution is granted only to service_role. The Worker must still verify the JWT, derive the actor UUID from its verified subject, enforce route capability and never accept an actor ID from browser input.
- Added static source tests for the security and transaction-shape requirements. These tests do not replace executing the migration against an isolated PostgreSQL staging database or testing rollback behavior.
- This migration is a draft only. It has not been applied to production or any database. The existing Edge Function remains unchanged. Worker application routes remain disabled until staging validation and an explicit deployment approval.


## Private candidate CV access parity review (2026-12-29)

- Re-read the active production `staff-applications` Edge Function source (read-only). CV access is a POST action requiring the verified staff user to hold `reviewer` or `system_admin`; `publisher` and `auditor` are denied.
- The handler accepts an application UUID, looks up `cv_storage_path` from `candidate_applications` on the server, and never accepts a storage path from the browser. The bucket is `candidate-cvs`; the handler requests a 60-second signed URL and inserts `candidate_cv_accessed` into `audit_logs` before returning the URL. If signing or audit insertion fails, it does not return the link.
- Required Worker parity: verify the bearer JWT, derive actor ID only from its verified subject, check the exact CV capability, fetch the application row and storage path server-side, create a short-lived signed URL, require a successful audit insert before returning it, and return only the URL plus minimal response metadata. Do not accept a client-provided storage path, expose service credentials, make the bucket public, proxy CV bytes through a base64 endpoint, or send CV contents to AI.
- Keep signed-link lifetime at 60 seconds unless a separately reviewed security decision changes it. Treat the signed URL as a bearer secret: no application logs, analytics, error messages, or persistent browser storage; avoid caching the response and use `Cache-Control: no-store`.
- Current Worker remains bootstrap-only: `/api/staff/session` is the only staff route and other `/api/*` routes return 503. No CV route is implemented or enabled. Existing production Edge Function and storage configuration were not changed.
- CORS currently permits only GET for the bootstrap session endpoint. A future CV POST endpoint needs a narrowly scoped preflight/method/header policy and tests; do not broaden CORS globally.
- No live CV file, applicant row, signed URL, or applicant personal data was retrieved in this review. This is source review and implementation guidance only; it is not a CV access test.


## Candidate application-list pagination review (2026-12-29)

- Re-read the active production `staff-applications` Edge Function. Its GET path sorts by `submitted_at` descending and applies `.limit(100)`; it returns `{ applications, roles }` and does not return a next-page cursor or a total count.
- Therefore the current endpoint exposes only the first 100 matching applications. It does not provide a way for the Manager client to request older pages. Do not describe this endpoint as a complete application register or use its response as a complete export.
- The current ordering has no explicit unique tie-breaker. If pagination is added, use deterministic ordering by `submitted_at DESC, id DESC` and an opaque, validated cursor based on both values (or a carefully tested range strategy). Do not rely on `submitted_at` alone because multiple rows can share timestamps.
- Preserve the existing response privacy rule: remove `cv_storage_path` from every list item and return only a boolean `has_cv`. Never return raw storage paths or signed CV links in the list response. Continue to enforce the application-read capability for every page; do not trust a role list or user ID supplied by the browser.
- The current production function returns personal application fields (name, email, phone, location, destinations, experience and skills) to authorized staff. A replacement must return only the fields needed by the Manager UI, apply `Cache-Control: no-store`, and avoid logging response bodies or applicant data.
- Proposed replacement contract (not implemented): `GET /api/applications?limit=...` with a server-capped page size (for example 50), optional opaque `cursor`, and response `{ applications, next_cursor }`. Return `next_cursor: null` only when the server has confirmed there is no next page. Do not expose an applicant total unless a separately authorized and consistently computed count is required by the product.
- Synthetic tests required before enabling the route: 0 rows; exactly one page; more than one page; duplicate `submitted_at` values; stable traversal without duplicates or omissions while data is unchanged; malformed/oversized cursor rejection; page-size upper bound; auditor allowed to read; unrelated roles denied; no `cv_storage_path` in any item; upstream/database failure returns no partial success.
- This is a source-level review and documented target contract. No live applicant rows were read, no endpoint was added, and no production database or function was changed.
