-- Disposable PostgreSQL certification for the applicant fee ledger and settlement RPC.
SET ROLE service_role;
DO $fee$
DECLARE
  v_payment_id uuid;
  v_first jsonb;
  v_retry jsonb;
BEGIN
  INSERT INTO public.applicant_fee_payments(
    idempotency_key, normalized_email, phone_e164, amount_kes,
    status, checkout_request_id
  ) VALUES (
    '12345678-1234-4234-8234-123456789012',
    'fee-candidate@example.test',
    '+254712345678',
    3500,
    'callback_received',
    'ws_CO_CERTIFICATION_123456'
  ) RETURNING id INTO v_payment_id;

  v_first := public.settle_applicant_fee_payment(
    v_payment_id,
    'ws_CO_CERTIFICATION_123456',
    'QAB123CERT',
    'fee-candidate@example.test',
    '+254712345678',
    3500
  );
  IF v_first->>'ok' <> 'true' OR v_first->>'already_settled' <> 'false' THEN
    RAISE EXCEPTION 'first settlement did not grant entitlement';
  END IF;

  v_retry := public.settle_applicant_fee_payment(
    v_payment_id,
    'ws_CO_CERTIFICATION_123456',
    'QAB123CERT',
    'fee-candidate@example.test',
    '+254712345678',
    3500
  );
  IF v_retry->>'ok' <> 'true' OR v_retry->>'already_settled' <> 'true' THEN
    RAISE EXCEPTION 'duplicate settlement was not idempotent';
  END IF;

  IF (SELECT count(*) FROM public.applicant_fee_entitlements
      WHERE normalized_email='fee-candidate@example.test') <> 1 THEN
    RAISE EXCEPTION 'duplicate settlement created multiple entitlements';
  END IF;
  IF (SELECT status FROM public.applicant_fee_payments WHERE id=v_payment_id) <> 'paid' THEN
    RAISE EXCEPTION 'verified payment was not marked paid';
  END IF;
END
$fee$;
RESET ROLE;

DO $permissions$
BEGIN
  IF has_table_privilege('anon','public.applicant_fee_payments','SELECT')
     OR has_table_privilege('authenticated','public.applicant_fee_payments','SELECT')
     OR has_table_privilege('anon','public.applicant_fee_entitlements','SELECT')
     OR has_table_privilege('authenticated','public.applicant_fee_entitlements','SELECT') THEN
    RAISE EXCEPTION 'browser role can read private fee data';
  END IF;
  IF has_function_privilege('anon','public.settle_applicant_fee_payment(uuid,text,text,text,text,integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.settle_applicant_fee_payment(uuid,text,text,text,text,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'browser role can execute settlement RPC';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='candidate_applications'
      AND column_name='applicant_fee_payment_id'
  ) THEN
    RAISE EXCEPTION 'candidate applications are not linked to verified payment records';
  END IF;
END
$permissions$;
