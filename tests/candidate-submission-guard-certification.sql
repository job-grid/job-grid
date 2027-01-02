-- Disposable PostgreSQL certification for candidate submission idempotency and rate limiting.
-- Run only after the candidate application baseline and submission guard migrations.
SET ROLE service_role;

DO $guard$
DECLARE
  v_first jsonb;
  v_retry jsonb;
  v_complete jsonb;
  v_duplicate jsonb;
  v_limited jsonb;
  v_id uuid;
BEGIN
  v_first := public.reserve_candidate_application_submission('candidate-guard@example.test', '10000000-0000-4000-8000-000000000001');
  IF v_first->>'reserved' <> 'true' THEN RAISE EXCEPTION 'first request was not reserved'; END IF;

  v_retry := public.reserve_candidate_application_submission('candidate-guard@example.test', '10000000-0000-4000-8000-000000000001');
  IF v_retry->>'in_progress' <> 'true' THEN RAISE EXCEPTION 'same-key concurrent retry was not blocked as in progress'; END IF;

  v_complete := public.complete_candidate_application_submission(
    'candidate-guard@example.test',
    '10000000-0000-4000-8000-000000000001',
    NULL,
    NULL,
    'Synthetic Candidate',
    '+254700000001',
    'KE',
    'Nairobi',
    '[{"country_code":"KE","city":"Nairobi"}]'::jsonb,
    'Synthetic experience summary for transactional certification.',
    'Synthetic testing and application certification skills.',
    'certification/synthetic-candidate.pdf',
    now()
  );
  IF v_complete->>'ok' <> 'true' OR v_complete->>'application_id' IS NULL THEN
    RAISE EXCEPTION 'application completion did not return a created application';
  END IF;
  v_id := (v_complete->>'application_id')::uuid;

  v_duplicate := public.reserve_candidate_application_submission('candidate-guard@example.test', '10000000-0000-4000-8000-000000000001');
  IF v_duplicate->>'duplicate' <> 'true' OR (v_duplicate->>'application_id')::uuid <> v_id THEN
    RAISE EXCEPTION 'completed retry did not return the original application';
  END IF;
  IF (SELECT count(*) FROM public.candidate_applications WHERE email='candidate-guard@example.test') <> 1 THEN
    RAISE EXCEPTION 'idempotent retry created more than one application';
  END IF;

  PERFORM public.reserve_candidate_application_submission('candidate-guard@example.test', '10000000-0000-4000-8000-000000000002');
  PERFORM public.reserve_candidate_application_submission('candidate-guard@example.test', '10000000-0000-4000-8000-000000000003');
  v_limited := public.reserve_candidate_application_submission('candidate-guard@example.test', '10000000-0000-4000-8000-000000000004');
  IF v_limited->>'rate_limited' <> 'true' THEN
    RAISE EXCEPTION 'fourth submission in one hour was not rate limited';
  END IF;

  IF (SELECT count(*) FROM public.candidate_submission_attempts WHERE lower(email)='candidate-guard@example.test') <> 3 THEN
    RAISE EXCEPTION 'rate-limit reservation ledger count is unexpected';
  END IF;
END
$guard$;

RESET ROLE;

-- Public roles must not access the private reservation ledger or execute its RPCs.
DO $$
BEGIN
  IF has_table_privilege('anon', 'public.candidate_submission_attempts', 'SELECT')
     OR has_table_privilege('authenticated', 'public.candidate_submission_attempts', 'SELECT') THEN
    RAISE EXCEPTION 'public roles unexpectedly have access to submission reservations';
  END IF;
  IF has_function_privilege('anon', 'public.reserve_candidate_application_submission(text,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.reserve_candidate_application_submission(text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'public roles unexpectedly can execute reservation RPC';
  END IF;
END
$$;
