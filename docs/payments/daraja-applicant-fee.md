# Job-Grid Daraja applicant fee integration

## Fixed commercial rule
- Applicant registration fee: KSh 3,500, charged once per normalized applicant email.
- A verified entitlement can be reused for multiple job applications.
- The browser never supplies the amount; the Edge Function fixes it at KSh 3,500.
- An STK callback alone never grants an entitlement. The server queries Daraja STK status and only then calls the settlement RPC.

## Required Supabase Edge Function secrets
Configure these in the Supabase project's Edge Function secrets store. Do not commit them or paste them into GitHub issues/chat:
- MPESA_ENVIRONMENT: `production` (live Safaricom Daraja API only; sandbox is intentionally disabled)
- MPESA_CONSUMER_KEY
- MPESA_CONSUMER_SECRET
- MPESA_SHORTCODE
- MPESA_PASSKEY
- MPESA_CALLBACK_URL: public HTTPS URL ending in `/functions/v1/mpesa-payments`
- MPESA_TRANSACTION_TYPE: `CustomerPayBillOnline` for Paybill or `CustomerBuyGoodsOnline` for Till
- PAYMENT_ALLOWED_ORIGIN: `https://jobs-grid.co.ke`
- SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (provided by the Supabase runtime in the deployment environment; never expose the service-role key in browser code)

## Callback routing
The same Edge Function receives Daraja callbacks. The callback is correlated to a previously created checkout request, checked against expected amount and phone, then verified using Daraja STK Query before settlement. Unknown or mismatched callbacks do not grant access.

## Live API requirement
Job-Grid must use Safaricom's production endpoint (`https://api.safaricom.co.ke`). The Edge Function rejects any environment value other than `production`; it must never silently fall back to sandbox. Live STK Push requests can debit real customer wallets, so only send a prompt after the applicant explicitly initiates payment and the production configuration has been reviewed.

## Important deployment gates
1. Confirm the shortcode is a Paybill and that the Daraja app has Lipa na M-Pesa Online (STK Push) enabled.
2. Set secrets through Supabase secret management; do not put values in source control.
3. Register the exact callback URL with the Daraja request payload.
4. Validate live Daraja configuration with controlled, explicitly authorized low-risk production checks; do not send test prompts to real applicants. Exercise success, cancellation, wrong amount/phone, duplicate callback, timeout and retry behavior using isolated automated tests and mocked Daraja responses.
5. Validate the SQL migration on disposable PostgreSQL and review production migration history before applying anything.
6. Do not deploy the function or apply the migration to production without explicit approval.

## Known scope boundary
The entitlement is unique by normalized email and is additionally checked against the same normalized Kenyan M-Pesa phone at payment-status and application-submission time. This prevents ordinary duplicate charges but is not a legally verified person identity. Before broad public release, link entitlement to a verified applicant identity (for example, verified national/passport ID plus phone) and define a controlled account-recovery process. Do not treat an email-only match as proof that two applications belong to the same person.
