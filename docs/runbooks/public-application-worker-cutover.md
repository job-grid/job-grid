# Public application Worker cutover runbook

## Current production state

The public application form must continue submitting to the existing Supabase Edge Function:

`/functions/v1/submit-application`

Do not change `scripts/apply.js` to call the Manager Worker until the Worker has been separately deployed, configured, and verified. The Worker is not currently deployed and has no production route or secret bindings.

## Cutover prerequisites

All of the following are required before changing the browser endpoint:

1. A dedicated Worker deployment and route are approved and configured. Do not reuse or alter the public Pages deployment as a shortcut.
2. Required Worker secrets are provisioned securely and verified against the exact Job-Grid Supabase project. Never put secrets in GitHub or browser code.
3. The Worker can authenticate staff requests using verified JWTs and trusted database roles.
4. Cloudflare edge rate limiting is configured for public application submission. The in-isolate limiter is only best-effort and is not a distributed control.
5. The Supabase secret-key authentication method used by the Worker is verified against the supported REST and Storage APIs.
6. The atomic audit SQL functions have been safely validated in an isolated environment. The current SQL migration is a draft and must not be applied to production.
7. Synthetic end-to-end tests pass without real applicant data.

## Required synthetic verification

- OPTIONS preflight allows only the expected methods and headers.
- Valid synthetic application submission returns the minimal success response.
- Invalid fields, duplicate fields, oversized body, invalid CV signature, and invalid job state are rejected.
- PDF, DOC, and DOCX fixtures are tested separately.
- CV objects are written only to the private `candidate-cvs` bucket with random object names.
- Application insert failure triggers CV cleanup.
- Ambiguous database timeout does not delete a CV that may belong to a committed application; an orphan reconciliation process is required.
- Applicant response never exposes storage paths, internal IDs, or staff data.
- Rate limiting works at the Cloudflare edge.
- Staff list, detail, note, status, and CV-link routes enforce their distinct capabilities.
- CV links are short-lived, no-store, and audit insertion succeeds before a link is returned.
- No CV contents or applicant PII are sent to AI.

## Safe browser endpoint switch

Only after every prerequisite passes and the owner explicitly approves cutover:

1. Change the public form endpoint to the approved same-origin Worker route.
2. Keep a simple rollback switch that restores the existing Supabase Edge Function endpoint.
3. Deploy through the separately approved Worker route; do not merge migration work into `main` as part of this step.
4. Verify with synthetic submissions only, then confirm the live form remains healthy.
5. Keep AppDeploy and the existing Supabase submission function available until the replacement has been accepted.

## Rollback

If any verification fails, immediately restore the browser endpoint to the existing Supabase Edge Function. Do not delete or disable the old service, and do not delete source records or storage objects during rollback.

## Current status

This document is a plan only. No endpoint switch, Worker deployment, secret provisioning, SQL migration, production data migration, DNS change, or cutover has been performed.
