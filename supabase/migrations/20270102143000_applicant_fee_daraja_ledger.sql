-- Applicant one-time KSh 3,500 fee ledger and entitlement.
-- Apply only after review and disposable PostgreSQL certification. Never run directly in production.
BEGIN;

CREATE TABLE IF NOT EXISTS public.applicant_fee_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  normalized_email text NOT NULL CHECK (normalized_email = lower(btrim(normalized_email))),
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^[+]254[17][0-9]{8}$'),
  amount_kes integer NOT NULL DEFAULT 3500 CHECK (amount_kes = 3500),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  provider text NOT NULL DEFAULT 'mpesa_daraja' CHECK (provider = 'mpesa_daraja'),
  status text NOT NULL DEFAULT 'initiated'
    CHECK (status IN ('initiated','callback_received','paid','failed','expired')),
  merchant_request_id text,
  checkout_request_id text UNIQUE,
  mpesa_receipt_number text UNIQUE,
  result_code text,
  result_description text,
  callback_received_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS applicant_fee_payments_email_created_idx
  ON public.applicant_fee_payments(normalized_email, created_at DESC);
CREATE INDEX IF NOT EXISTS applicant_fee_payments_phone_created_idx
  ON public.applicant_fee_payments(phone_e164, created_at DESC);

CREATE TABLE IF NOT EXISTS public.applicant_fee_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_email text NOT NULL UNIQUE
    CHECK (normalized_email = lower(btrim(normalized_email))),
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^[+]254[17][0-9]{8}$'),
  payment_id uuid NOT NULL UNIQUE REFERENCES public.applicant_fee_payments(id) ON DELETE RESTRICT,
  amount_kes integer NOT NULL DEFAULT 3500 CHECK (amount_kes = 3500),
  granted_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.candidate_applications
  ADD COLUMN IF NOT EXISTS applicant_fee_payment_id uuid
  REFERENCES public.applicant_fee_payments(id) ON DELETE RESTRICT;

ALTER TABLE public.applicant_fee_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicant_fee_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.applicant_fee_payments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.applicant_fee_entitlements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.applicant_fee_payments TO service_role;
GRANT ALL ON TABLE public.applicant_fee_entitlements TO service_role;

CREATE OR REPLACE FUNCTION public.settle_applicant_fee_payment(
  p_payment_id uuid,
  p_checkout_request_id text,
  p_mpesa_receipt_number text,
  p_normalized_email text,
  p_phone_e164 text,
  p_amount_kes integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payment public.applicant_fee_payments%ROWTYPE;
  v_entitlement_id uuid;
BEGIN
  IF p_amount_kes <> 3500 OR p_mpesa_receipt_number IS NULL
     OR length(btrim(p_mpesa_receipt_number)) < 6 THEN
    RAISE EXCEPTION 'Invalid verified payment details' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_payment
  FROM public.applicant_fee_payments
  WHERE id = p_payment_id
    AND checkout_request_id = p_checkout_request_id
    AND normalized_email = lower(btrim(p_normalized_email))
    AND phone_e164 = p_phone_e164
    AND amount_kes = p_amount_kes
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent not found or does not match' USING ERRCODE = 'P0002';
  END IF;

  IF v_payment.status = 'paid' THEN
    SELECT id INTO v_entitlement_id
    FROM public.applicant_fee_entitlements
    WHERE normalized_email = v_payment.normalized_email;
    RETURN jsonb_build_object('ok', true, 'already_settled', true, 'entitlement_id', v_entitlement_id);
  END IF;

  IF v_payment.status NOT IN ('initiated','callback_received') THEN
    RAISE EXCEPTION 'Payment intent is not payable' USING ERRCODE = '55000';
  END IF;

  UPDATE public.applicant_fee_payments
  SET status = 'paid',
      mpesa_receipt_number = p_mpesa_receipt_number,
      paid_at = now(),
      updated_at = now(),
      result_code = '0',
      result_description = 'Verified with Daraja STK Query'
  WHERE id = p_payment_id;

  INSERT INTO public.applicant_fee_entitlements(normalized_email, phone_e164, payment_id)
  VALUES (v_payment.normalized_email, v_payment.phone_e164, p_payment_id)
  ON CONFLICT (normalized_email) DO NOTHING;

  SELECT id INTO v_entitlement_id
  FROM public.applicant_fee_entitlements
  WHERE normalized_email = v_payment.normalized_email;

  RETURN jsonb_build_object('ok', true, 'already_settled', false, 'entitlement_id', v_entitlement_id);
END;
$$;

REVOKE ALL ON FUNCTION public.settle_applicant_fee_payment(uuid,text,text,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_applicant_fee_payment(uuid,text,text,text,text,integer) TO service_role;

COMMIT;
),
  amount_kes integer NOT NULL DEFAULT 3500 CHECK (amount_kes = 3500),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  provider text NOT NULL DEFAULT 'mpesa_daraja' CHECK (provider = 'mpesa_daraja'),
  status text NOT NULL DEFAULT 'initiated'
    CHECK (status IN ('initiated','callback_received','paid','failed','expired')),
  merchant_request_id text,
  checkout_request_id text UNIQUE,
  mpesa_receipt_number text UNIQUE,
  result_code text,
  result_description text,
  callback_received_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS applicant_fee_payments_email_created_idx
  ON public.applicant_fee_payments(normalized_email, created_at DESC);

CREATE TABLE IF NOT EXISTS public.applicant_fee_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_email text NOT NULL UNIQUE
    CHECK (normalized_email = lower(btrim(normalized_email))),
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^[+]254[17][0-9]{8}$'),
  payment_id uuid NOT NULL UNIQUE REFERENCES public.applicant_fee_payments(id) ON DELETE RESTRICT,
  amount_kes integer NOT NULL DEFAULT 3500 CHECK (amount_kes = 3500),
  granted_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.candidate_applications
  ADD COLUMN IF NOT EXISTS applicant_fee_payment_id uuid
  REFERENCES public.applicant_fee_payments(id) ON DELETE RESTRICT;

ALTER TABLE public.applicant_fee_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicant_fee_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.applicant_fee_payments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.applicant_fee_entitlements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.applicant_fee_payments TO service_role;
GRANT ALL ON TABLE public.applicant_fee_entitlements TO service_role;

CREATE OR REPLACE FUNCTION public.settle_applicant_fee_payment(
  p_payment_id uuid,
  p_checkout_request_id text,
  p_mpesa_receipt_number text,
  p_normalized_email text,
  p_phone_e164 text,
  p_amount_kes integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payment public.applicant_fee_payments%ROWTYPE;
  v_entitlement_id uuid;
BEGIN
  IF p_amount_kes <> 3500 OR p_mpesa_receipt_number IS NULL
     OR length(btrim(p_mpesa_receipt_number)) < 6 THEN
    RAISE EXCEPTION 'Invalid verified payment details' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_payment
  FROM public.applicant_fee_payments
  WHERE id = p_payment_id
    AND checkout_request_id = p_checkout_request_id
    AND normalized_email = lower(btrim(p_normalized_email))
    AND phone_e164 = p_phone_e164
    AND amount_kes = p_amount_kes
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent not found or does not match' USING ERRCODE = 'P0002';
  END IF;

  IF v_payment.status = 'paid' THEN
    SELECT id INTO v_entitlement_id
    FROM public.applicant_fee_entitlements
    WHERE normalized_email = v_payment.normalized_email;
    RETURN jsonb_build_object('ok', true, 'already_settled', true, 'entitlement_id', v_entitlement_id);
  END IF;

  IF v_payment.status NOT IN ('initiated','callback_received') THEN
    RAISE EXCEPTION 'Payment intent is not payable' USING ERRCODE = '55000';
  END IF;

  UPDATE public.applicant_fee_payments
  SET status = 'paid',
      mpesa_receipt_number = p_mpesa_receipt_number,
      paid_at = now(),
      updated_at = now(),
      result_code = '0',
      result_description = 'Verified with Daraja STK Query'
  WHERE id = p_payment_id;

  INSERT INTO public.applicant_fee_entitlements(normalized_email, phone_e164, payment_id)
  VALUES (v_payment.normalized_email, v_payment.phone_e164, p_payment_id)
  ON CONFLICT (normalized_email) DO NOTHING;

  SELECT id INTO v_entitlement_id
  FROM public.applicant_fee_entitlements
  WHERE normalized_email = v_payment.normalized_email;

  RETURN jsonb_build_object('ok', true, 'already_settled', false, 'entitlement_id', v_entitlement_id);
END;
$$;

REVOKE ALL ON FUNCTION public.settle_applicant_fee_payment(uuid,text,text,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_applicant_fee_payment(uuid,text,text,text,text,integer) TO service_role;

COMMIT;
),
  payment_id uuid NOT NULL UNIQUE REFERENCES public.applicant_fee_payments(id) ON DELETE RESTRICT,
  amount_kes integer NOT NULL DEFAULT 3500 CHECK (amount_kes = 3500),
  granted_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.candidate_applications
  ADD COLUMN IF NOT EXISTS applicant_fee_payment_id uuid
  REFERENCES public.applicant_fee_payments(id) ON DELETE RESTRICT;

ALTER TABLE public.applicant_fee_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicant_fee_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.applicant_fee_payments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.applicant_fee_entitlements FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.applicant_fee_payments TO service_role;
GRANT ALL ON TABLE public.applicant_fee_entitlements TO service_role;

CREATE OR REPLACE FUNCTION public.settle_applicant_fee_payment(
  p_payment_id uuid,
  p_checkout_request_id text,
  p_mpesa_receipt_number text,
  p_normalized_email text,
  p_phone_e164 text,
  p_amount_kes integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_payment public.applicant_fee_payments%ROWTYPE;
  v_entitlement_id uuid;
BEGIN
  IF p_amount_kes <> 3500 OR p_mpesa_receipt_number IS NULL
     OR length(btrim(p_mpesa_receipt_number)) < 6 THEN
    RAISE EXCEPTION 'Invalid verified payment details' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_payment
  FROM public.applicant_fee_payments
  WHERE id = p_payment_id
    AND checkout_request_id = p_checkout_request_id
    AND normalized_email = lower(btrim(p_normalized_email))
    AND phone_e164 = p_phone_e164
    AND amount_kes = p_amount_kes
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent not found or does not match' USING ERRCODE = 'P0002';
  END IF;

  IF v_payment.status = 'paid' THEN
    SELECT id INTO v_entitlement_id
    FROM public.applicant_fee_entitlements
    WHERE normalized_email = v_payment.normalized_email;
    RETURN jsonb_build_object('ok', true, 'already_settled', true, 'entitlement_id', v_entitlement_id);
  END IF;

  IF v_payment.status NOT IN ('initiated','callback_received') THEN
    RAISE EXCEPTION 'Payment intent is not payable' USING ERRCODE = '55000';
  END IF;

  UPDATE public.applicant_fee_payments
  SET status = 'paid',
      mpesa_receipt_number = p_mpesa_receipt_number,
      paid_at = now(),
      updated_at = now(),
      result_code = '0',
      result_description = 'Verified with Daraja STK Query'
  WHERE id = p_payment_id;

  INSERT INTO public.applicant_fee_entitlements(normalized_email, phone_e164, payment_id)
  VALUES (v_payment.normalized_email, v_payment.phone_e164, p_payment_id)
  ON CONFLICT (normalized_email) DO NOTHING;

  SELECT id INTO v_entitlement_id
  FROM public.applicant_fee_entitlements
  WHERE normalized_email = v_payment.normalized_email;

  RETURN jsonb_build_object('ok', true, 'already_settled', false, 'entitlement_id', v_entitlement_id);
END;
$$;

REVOKE ALL ON FUNCTION public.settle_applicant_fee_payment(uuid,text,text,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_applicant_fee_payment(uuid,text,text,text,text,integer) TO service_role;

COMMIT;
