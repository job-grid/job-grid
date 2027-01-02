-- Runtime certification for the atomic candidate-application RPC.
-- Run only in the disposable PostgreSQL 17 CI database.

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.staff_application_audited_mutation(uuid,uuid,text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute the staff application mutation RPC';
  END IF;
  IF has_function_privilege('authenticated', 'public.staff_application_audited_mutation(uuid,uuid,text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute the staff application mutation RPC';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.staff_application_audited_mutation(uuid,uuid,text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute the staff application mutation RPC';
  END IF;
END
$$;

CREATE FUNCTION public.__test_reject_selected_audit()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF current_setting('test.fail_audit_action', true) = NEW.action THEN
    RAISE EXCEPTION 'synthetic audit sink failure';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER __test_reject_selected_audit
BEFORE INSERT ON public.audit_logs
FOR EACH ROW EXECUTE FUNCTION public.__test_reject_selected_audit();

SET ROLE service_role;

-- A failed status audit must roll back the status mutation.
SELECT set_config('test.fail_audit_action', 'candidate_application_status_changed', false);
DO $$
BEGIN
  BEGIN
    PERFORM public.staff_application_audited_mutation(
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'status', 'shortlisted', NULL, 'submitted'
    );
    RAISE EXCEPTION 'expected status audit failure did not occur';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'expected status audit failure did not occur' THEN RAISE; END IF;
    IF SQLERRM <> 'synthetic audit sink failure' THEN RAISE; END IF;
  END;
  IF (SELECT status FROM public.candidate_applications WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 'submitted' THEN
    RAISE EXCEPTION 'status mutation was not rolled back with the audit failure';
  END IF;
END
$$;

SELECT set_config('test.fail_audit_action', '', false);
SELECT public.staff_application_audited_mutation(
  '11111111-1111-4111-8111-111111111111',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'status', 'shortlisted', NULL, 'submitted'
);
DO $$
BEGIN
  IF (SELECT status FROM public.candidate_applications WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 'shortlisted' THEN
    RAISE EXCEPTION 'successful status mutation was not committed';
  END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE action = 'candidate_application_status_changed') <> 1 THEN
    RAISE EXCEPTION 'successful status mutation did not create exactly one audit row';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.audit_logs
     WHERE action = 'candidate_application_status_changed'
       AND details->>'previous_status' = 'submitted'
       AND details->>'status' = 'shortlisted'
  ) THEN
    RAISE EXCEPTION 'status audit did not preserve previous and new status values';
  END IF;
END
$$;


-- A stale staff screen must be rejected without mutation or audit insertion.
DO $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.staff_application_audited_mutation(
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'status', 'rejected', NULL, 'submitted'
  );
  IF coalesce((v_result->>'conflict')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'stale status update did not return a conflict';
  END IF;
  IF v_result->>'current_status' <> 'shortlisted' THEN
    RAISE EXCEPTION 'stale status conflict did not return the current status';
  END IF;
  IF (SELECT status FROM public.candidate_applications WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 'shortlisted' THEN
    RAISE EXCEPTION 'stale status update changed the application';
  END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE action = 'candidate_application_status_changed') <> 1 THEN
    RAISE EXCEPTION 'stale status update unexpectedly wrote an audit row';
  END IF;
END
$$;

-- A failed note audit must roll back the note insert.
SELECT set_config('test.fail_audit_action', 'candidate_internal_note_added', false);
DO $$
BEGIN
  BEGIN
    PERFORM public.staff_application_audited_mutation(
      '11111111-1111-4111-8111-111111111111',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'note', NULL, 'Synthetic private review note'
    );
    RAISE EXCEPTION 'expected note audit failure did not occur';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'expected note audit failure did not occur' THEN RAISE; END IF;
    IF SQLERRM <> 'synthetic audit sink failure' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.candidate_application_notes WHERE application_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') <> 0 THEN
    RAISE EXCEPTION 'note insert was not rolled back with the audit failure';
  END IF;
END
$$;

SELECT set_config('test.fail_audit_action', '', false);
SELECT public.staff_application_audited_mutation(
  '11111111-1111-4111-8111-111111111111',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'note', NULL, 'Synthetic private review note'
);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.candidate_application_notes WHERE application_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') <> 1 THEN
    RAISE EXCEPTION 'successful note mutation was not committed';
  END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE action = 'candidate_internal_note_added') <> 1 THEN
    RAISE EXCEPTION 'successful note mutation did not create exactly one audit row';
  END IF;
END
$$;

-- A staff identity without the required role must not mutate an application.
DO $$
BEGIN
  BEGIN
    PERFORM public.staff_application_audited_mutation(
      '33333333-3333-4333-8333-333333333333',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'status', 'rejected', NULL, 'submitted'
    );
    RAISE EXCEPTION 'unauthorized staff mutation unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;

-- A publisher may update status but may not create private notes.
DO $$
BEGIN
  BEGIN
    PERFORM public.staff_application_audited_mutation(
      '22222222-2222-4222-8222-222222222222',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'note', NULL, 'Not permitted'
    );
    RAISE EXCEPTION 'publisher unexpectedly created an internal note';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;

RESET ROLE;
DROP TRIGGER __test_reject_selected_audit ON public.audit_logs;
DROP FUNCTION public.__test_reject_selected_audit();
