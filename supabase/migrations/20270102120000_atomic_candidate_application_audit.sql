-- PR ONLY: do not apply to production until separately approved.
-- Atomic staff candidate-application mutations and audit writes.
-- Status changes use compare-and-set under a row lock to reject stale staff screens.

DROP FUNCTION IF EXISTS public.staff_application_audited_mutation(uuid, uuid, text, text, text);

CREATE FUNCTION public.staff_application_audited_mutation(
  p_actor_id uuid,
  p_application_id uuid,
  p_action text,
  p_status text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_expected_status text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_roles text[];
  v_note_id uuid;
  v_application_id uuid;
  v_previous_status text;
  v_note text;
BEGIN
  IF p_actor_id IS NULL OR p_application_id IS NULL THEN
    RAISE EXCEPTION 'Staff actor and application ID are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(sr.role)
    INTO v_roles
  FROM public.staff_roles AS sr
  WHERE sr.user_id = p_actor_id;

  IF p_action = 'status' THEN
    IF NOT coalesce(v_roles && ARRAY['reviewer', 'publisher', 'system_admin']::text[], false) THEN
      RAISE EXCEPTION 'This account cannot update candidate application status'
        USING ERRCODE = '42501';
    END IF;

    IF p_status IS NULL OR p_status NOT IN (
      'submitted', 'under_review', 'shortlisted', 'matched',
      'referred', 'interview', 'placed', 'rejected', 'withdrawn'
    ) THEN
      RAISE EXCEPTION 'Invalid candidate application status'
        USING ERRCODE = '22023';
    END IF;
    IF p_expected_status IS NULL OR p_expected_status NOT IN (
      'submitted', 'under_review', 'shortlisted', 'matched',
      'referred', 'interview', 'placed', 'rejected', 'withdrawn'
    ) THEN
      RAISE EXCEPTION 'Expected current status is required'
        USING ERRCODE = '22023';
    END IF;

    SELECT ca.status
      INTO v_previous_status
      FROM public.candidate_applications AS ca
     WHERE ca.id = p_application_id
     FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Candidate application was not found'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_previous_status IS DISTINCT FROM p_expected_status THEN
      RETURN jsonb_build_object(
        'ok', false,
        'conflict', true,
        'current_status', v_previous_status
      );
    END IF;

    UPDATE public.candidate_applications
       SET status = p_status,
           updated_at = now()
     WHERE id = p_application_id
     RETURNING id INTO v_application_id;

    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, details
    ) VALUES (
      p_actor_id,
      'candidate_application_status_changed',
      'candidate_application',
      p_application_id::text,
      jsonb_build_object('previous_status', v_previous_status, 'status', p_status)
    );

    RETURN jsonb_build_object('ok', true, 'action', 'status', 'application_id', v_application_id);
  ELSIF p_action = 'note' THEN
    IF NOT coalesce(v_roles && ARRAY['reviewer', 'system_admin']::text[], false) THEN
      RAISE EXCEPTION 'This account cannot add candidate application notes'
        USING ERRCODE = '42501';
    END IF;

    v_note := btrim(coalesce(p_note, ''));
    IF length(v_note) < 1 OR length(v_note) > 5000 THEN
      RAISE EXCEPTION 'Internal note must be 1–5000 characters'
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.candidate_application_notes (
      application_id, author_id, note
    ) VALUES (
      p_application_id, p_actor_id, v_note
    )
    RETURNING id INTO v_note_id;

    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, details
    ) VALUES (
      p_actor_id,
      'candidate_internal_note_added',
      'candidate_application',
      p_application_id::text,
      jsonb_build_object('note_id', v_note_id)
    );

    RETURN jsonb_build_object('ok', true, 'action', 'note', 'application_id', p_application_id, 'note_id', v_note_id);
  ELSE
    RAISE EXCEPTION 'Unsupported candidate application mutation'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.staff_application_audited_mutation(uuid, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_application_audited_mutation(uuid, uuid, text, text, text, text)
  TO service_role;

COMMENT ON FUNCTION public.staff_application_audited_mutation(uuid, uuid, text, text, text, text)
  IS 'Atomically performs an authorized staff candidate-application status or internal-note mutation with its audit record; status changes require expected-current-status compare-and-set.';
