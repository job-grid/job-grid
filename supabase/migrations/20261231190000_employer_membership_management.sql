-- Organisation-scoped employer membership administration.
-- PR-only: do not apply to production without separate approval.
BEGIN;

CREATE OR REPLACE FUNCTION public.employer_membership_manage(
  p_actor_id uuid,
  p_employer_id uuid,
  p_membership_id uuid,
  p_operation text,
  p_member_role text DEFAULT NULL,
  p_membership_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_role text;
  v_target public.employer_memberships%ROWTYPE;
  v_old_role text;
  v_old_status text;
  v_owner_count integer;
BEGIN
  IF p_actor_id IS NULL OR p_employer_id IS NULL OR p_membership_id IS NULL THEN
    RAISE EXCEPTION 'Membership identifiers are required' USING ERRCODE = '22023';
  END IF;
  IF p_operation NOT IN ('set_role', 'set_status') THEN
    RAISE EXCEPTION 'Unsupported membership operation' USING ERRCODE = '22023';
  END IF;

  -- Lock the organisation row to serialize owner-count checks and membership changes.
  PERFORM 1 FROM public.employer_organizations WHERE id = p_employer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organisation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT member_role INTO v_actor_role
  FROM public.employer_memberships
  WHERE employer_id = p_employer_id AND user_id = p_actor_id
    AND membership_status = 'active'
  FOR UPDATE;
  IF NOT FOUND OR v_actor_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Active owner or admin membership required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_target
  FROM public.employer_memberships
  WHERE id = p_membership_id AND employer_id = p_employer_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Membership not found' USING ERRCODE = 'P0002';
  END IF;

  v_old_role := v_target.member_role;
  v_old_status := v_target.membership_status;

  IF p_operation = 'set_role' THEN
    IF p_member_role NOT IN ('owner', 'admin', 'recruiter', 'viewer') THEN
      RAISE EXCEPTION 'Invalid membership role' USING ERRCODE = '22023';
    END IF;
    IF v_actor_role <> 'owner' AND
       (v_old_role IN ('owner', 'admin') OR p_member_role IN ('owner', 'admin')) THEN
      RAISE EXCEPTION 'Only an owner can change owner or admin roles' USING ERRCODE = '42501';
    END IF;
    IF v_old_role = 'owner' AND v_target.membership_status = 'active' AND p_member_role <> 'owner' THEN
      SELECT count(*) INTO v_owner_count
      FROM public.employer_memberships
      WHERE employer_id = p_employer_id AND member_role = 'owner'
        AND membership_status = 'active' AND id <> p_membership_id;
      IF v_owner_count < 1 THEN
        RAISE EXCEPTION 'An organisation must retain at least one active owner' USING ERRCODE = '23514';
      END IF;
    END IF;
    UPDATE public.employer_memberships
    SET member_role = p_member_role, updated_at = now()
    WHERE id = p_membership_id;
  ELSE
    IF p_membership_status NOT IN ('active', 'suspended', 'revoked') THEN
      RAISE EXCEPTION 'Invalid membership status' USING ERRCODE = '22023';
    END IF;
    IF v_actor_role <> 'owner' AND v_old_role IN ('owner', 'admin') THEN
      RAISE EXCEPTION 'Only an owner can change owner or admin membership status' USING ERRCODE = '42501';
    END IF;
    IF v_old_role = 'owner' AND v_target.membership_status = 'active'
       AND p_membership_status <> 'active' THEN
      SELECT count(*) INTO v_owner_count
      FROM public.employer_memberships
      WHERE employer_id = p_employer_id AND member_role = 'owner'
        AND membership_status = 'active' AND id <> p_membership_id;
      IF v_owner_count < 1 THEN
        RAISE EXCEPTION 'An organisation must retain at least one active owner' USING ERRCODE = '23514';
      END IF;
    END IF;
    UPDATE public.employer_memberships
    SET membership_status = p_membership_status, updated_at = now()
    WHERE id = p_membership_id;
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_actor_id,
    'employer_membership_' || p_operation,
    'employer_membership',
    p_membership_id,
    jsonb_build_object(
      'employer_id', p_employer_id,
      'old_role', v_old_role,
      'new_role', CASE WHEN p_operation = 'set_role' THEN p_member_role ELSE v_old_role END,
      'old_status', v_old_status,
      'new_status', CASE WHEN p_operation = 'set_status' THEN p_membership_status ELSE v_old_status END
    )
  );

  RETURN jsonb_build_object(
    'id', p_membership_id,
    'employer_id', p_employer_id,
    'member_role', CASE WHEN p_operation = 'set_role' THEN p_member_role ELSE v_old_role END,
    'membership_status', CASE WHEN p_operation = 'set_status' THEN p_membership_status ELSE v_old_status END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.employer_membership_manage(uuid,uuid,uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.employer_membership_manage(uuid,uuid,uuid,text,text,text) TO service_role;

COMMIT;
