-- destructive-review: phase0-controlled-test
-- PR ONLY: transactional candidate submission reservations.
-- Idempotency is per client-generated UUID; email is rate-limited independently.
-- A reservation and application completion are serialized in PostgreSQL.
BEGIN;

ALTER TABLE public.candidate_applications
  ADD COLUMN IF NOT EXISTS preferred_destinations jsonb;
UPDATE public.candidate_applications
   SET preferred_destinations = '[]'::jsonb
 WHERE preferred_destinations IS NULL;
ALTER TABLE public.candidate_applications
  ALTER COLUMN preferred_destinations SET DEFAULT '[]'::jsonb,
  ALTER COLUMN preferred_destinations SET NOT NULL;
DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conname = 'candidate_applications_preferred_destinations_array_check'
       AND conrelid = 'public.candidate_applications'::regclass
  ) THEN
    ALTER TABLE public.candidate_applications
      ADD CONSTRAINT candidate_applications_preferred_destinations_array_check
      CHECK (jsonb_typeof(preferred_destinations) = 'array');
  END IF;
END;
$constraint$;

CREATE TABLE public.candidate_submission_attempts (
  idempotency_key uuid PRIMARY KEY,
  email text NOT NULL CHECK (length(btrim(email)) BETWEEN 5 AND 254),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'completed')),
  application_id uuid REFERENCES public.candidate_applications(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK ((state = 'reserved' AND application_id IS NULL AND completed_at IS NULL)
      OR (state = 'completed' AND application_id IS NOT NULL AND completed_at IS NOT NULL))
);
CREATE INDEX candidate_submission_attempts_email_created_idx
  ON public.candidate_submission_attempts (lower(email), created_at DESC);
ALTER TABLE public.candidate_submission_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.candidate_submission_attempts FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reserve_candidate_application_submission(
  p_email text,
  p_idempotency_key uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_attempt public.candidate_submission_attempts%ROWTYPE;
  v_count integer;
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  IF v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'Valid email and idempotency key are required' USING ERRCODE = '22023';
  END IF;

  -- Lock the key first, then the normalized email, always in this order.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('candidate-submission-key:' || p_idempotency_key::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('candidate-submission-email:' || v_email, 0)
  );

  -- Idempotency records are retained for 24 hours, after which a key may be reused.
  DELETE FROM public.candidate_submission_attempts
   WHERE created_at <= now() - interval '24 hours';

  SELECT * INTO v_attempt
    FROM public.candidate_submission_attempts
   WHERE idempotency_key = p_idempotency_key
   FOR UPDATE;

  IF FOUND THEN
    IF lower(v_attempt.email) <> v_email THEN
      RAISE EXCEPTION 'Idempotency key is already associated with another submission' USING ERRCODE = '22023';
    END IF;
    IF v_attempt.state = 'completed' THEN
      RETURN jsonb_build_object('ok', true, 'duplicate', true, 'application_id', v_attempt.application_id);
    END IF;
    IF v_attempt.created_at > now() - interval '15 minutes' THEN
      RETURN jsonb_build_object('ok', false, 'in_progress', true);
    END IF;
    DELETE FROM public.candidate_submission_attempts WHERE idempotency_key = p_idempotency_key;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.candidate_submission_attempts
   WHERE lower(email) = v_email
     AND created_at > now() - interval '1 hour'
     AND (state = 'completed' OR created_at > now() - interval '15 minutes');

  IF v_count >= 3 THEN
    RETURN jsonb_build_object('ok', false, 'rate_limited', true);
  END IF;

  INSERT INTO public.candidate_submission_attempts (idempotency_key, email)
  VALUES (p_idempotency_key, v_email);

  RETURN jsonb_build_object('ok', true, 'reserved', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_candidate_application_submission(
  p_email text,
  p_idempotency_key uuid,
  p_applicant_fee_payment_id uuid,
  p_job_id uuid,
  p_full_name text,
  p_phone text,
  p_country_code text,
  p_city text,
  p_preferred_destinations jsonb,
  p_experience_summary text,
  p_skills text,
  p_cv_storage_path text,
  p_consent_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_attempt public.candidate_submission_attempts%ROWTYPE;
  v_application_id uuid;
  v_email text := lower(btrim(coalesce(p_email, '')));
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('candidate-submission-key:' || p_idempotency_key::text, 0)
  );
  SELECT * INTO v_attempt
    FROM public.candidate_submission_attempts
   WHERE idempotency_key = p_idempotency_key
   FOR UPDATE;

  IF NOT FOUND OR lower(v_attempt.email) <> v_email THEN
    RAISE EXCEPTION 'Submission reservation was not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_attempt.state = 'completed' THEN
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'application_id', v_attempt.application_id);
  END IF;
  IF v_attempt.created_at <= now() - interval '15 minutes' THEN
    RAISE EXCEPTION 'Submission reservation expired; reserve again' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.candidate_applications (
    job_id, applicant_fee_payment_id, full_name, email, phone, country_code, city, preferred_destinations,
    experience_summary, skills, cv_storage_path, consent_at
  ) VALUES (
    p_job_id, p_applicant_fee_payment_id, btrim(p_full_name), v_email, btrim(p_phone), upper(btrim(p_country_code)),
    nullif(btrim(coalesce(p_city, '')), ''), coalesce(p_preferred_destinations, '[]'::jsonb),
    btrim(p_experience_summary), btrim(p_skills), p_cv_storage_path, p_consent_at
  ) RETURNING id INTO v_application_id;

  UPDATE public.candidate_submission_attempts
     SET state = 'completed', application_id = v_application_id, completed_at = now()
   WHERE idempotency_key = p_idempotency_key;

  RETURN jsonb_build_object('ok', true, 'application_id', v_application_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_candidate_application_submission(
  p_email text,
  p_idempotency_key uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.candidate_submission_attempts
   WHERE idempotency_key = p_idempotency_key
     AND lower(email) = lower(btrim(coalesce(p_email, '')))
     AND state = 'reserved';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.reserve_candidate_application_submission(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_candidate_application_submission(text, uuid, uuid, uuid, text, text, text, text, jsonb, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_candidate_application_submission(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_candidate_application_submission(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_candidate_application_submission(text, uuid, uuid, uuid, text, text, text, text, jsonb, text, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_candidate_application_submission(text, uuid) TO service_role;

COMMENT ON TABLE public.candidate_submission_attempts IS
  'Private idempotency and transactional per-email rate-limit reservations for candidate application submissions.';
COMMIT;
