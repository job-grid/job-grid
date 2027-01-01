-- Secure employer team invitations and verified-email acceptance.
-- PR-only. Do not apply to production without separate approval.
BEGIN;

CREATE TABLE IF NOT EXISTS public.employer_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id uuid NOT NULL REFERENCES public.employer_organizations(id) ON DELETE RESTRICT,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 5 AND 254),
  invited_role text NOT NULL CHECK (invited_role IN ('owner','admin','recruiter','viewer')),
  invited_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  invited_user_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  invitation_status text NOT NULL DEFAULT 'pending'
    CHECK (invitation_status IN ('pending','sent','accepted','failed','revoked')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS employer_invitations_one_open_email_idx
  ON public.employer_invitations(employer_id, email)
  WHERE invitation_status IN ('pending','sent');
CREATE INDEX IF NOT EXISTS employer_invitations_org_created_idx
  ON public.employer_invitations(employer_id, created_at DESC);

ALTER TABLE public.employer_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.employer_invitations FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.employer_invitations TO service_role;

CREATE OR REPLACE FUNCTION public.employer_invitation_start(
  p_actor_id uuid, p_employer_id uuid, p_email text, p_role text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_actor_role text; v_id uuid;
BEGIN
  IF p_actor_id IS NULL OR p_employer_id IS NULL OR p_email IS NULL OR
     p_email <> lower(btrim(p_email)) OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR
     p_role NOT IN ('owner','admin','recruiter','viewer') THEN
    RAISE EXCEPTION 'Invalid invitation details' USING ERRCODE = '22023';
  END IF;
  SELECT member_role INTO v_actor_role
  FROM public.employer_memberships
  WHERE employer_id = p_employer_id AND user_id = p_actor_id AND membership_status = 'active'
  FOR UPDATE;
  IF NOT FOUND OR v_actor_role NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'Active owner or admin membership required' USING ERRCODE = '42501';
  END IF;
  IF v_actor_role <> 'owner' AND p_role IN ('owner','admin') THEN
    RAISE EXCEPTION 'Only an owner can invite an owner or admin' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.employer_memberships m
    JOIN auth.users u ON u.id = m.user_id
    WHERE m.employer_id = p_employer_id AND lower(u.email) = p_email
      AND m.membership_status IN ('active','invited')
  ) THEN
    RAISE EXCEPTION 'This email already has an organisation membership' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.employer_invitations(employer_id,email,invited_role,invited_by)
  VALUES (p_employer_id,p_email,p_role,p_actor_id) RETURNING id INTO v_id;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,details)
  VALUES (p_actor_id,'employer_invitation_created','employer_invitation',v_id,
    jsonb_build_object('employer_id',p_employer_id,'role',p_role));
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.employer_invitation_finalize(
  p_invitation_id uuid, p_invited_user_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_inv public.employer_invitations%ROWTYPE;
BEGIN
  SELECT * INTO v_inv FROM public.employer_invitations
  WHERE id = p_invitation_id AND invitation_status = 'pending'
  FOR UPDATE;
  IF NOT FOUND OR v_inv.expires_at <= now() OR p_invited_user_id IS NULL THEN
    RAISE EXCEPTION 'Invitation is not available' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_invited_user_id AND lower(email) = v_inv.email) THEN
    RAISE EXCEPTION 'Invited account does not match invitation email' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.employer_memberships(employer_id,user_id,member_role,membership_status,invited_by)
  VALUES (v_inv.employer_id,p_invited_user_id,v_inv.invited_role,'invited',v_inv.invited_by);
  UPDATE public.employer_invitations SET invited_user_id = p_invited_user_id,
    invitation_status = 'sent', updated_at = now() WHERE id = p_invitation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.employer_invitation_fail(p_invitation_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE public.employer_invitations SET invitation_status = 'failed', updated_at = now()
  WHERE id = p_invitation_id AND invitation_status = 'pending';
$$;

CREATE OR REPLACE FUNCTION public.employer_invitation_accept(
  p_actor_id uuid, p_invitation_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_inv public.employer_invitations%ROWTYPE; v_email text; v_confirmed timestamptz;
BEGIN
  SELECT lower(email), email_confirmed_at INTO v_email, v_confirmed
  FROM auth.users WHERE id = p_actor_id;
  IF NOT FOUND OR v_confirmed IS NULL THEN
    RAISE EXCEPTION 'A verified email session is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_inv FROM public.employer_invitations
  WHERE id = p_invitation_id AND invitation_status = 'sent'
  FOR UPDATE;
  IF NOT FOUND OR v_inv.expires_at <= now() OR v_inv.invited_user_id <> p_actor_id OR v_inv.email <> v_email THEN
    RAISE EXCEPTION 'Invitation is invalid or expired' USING ERRCODE = '42501';
  END IF;
  UPDATE public.employer_memberships SET membership_status = 'active', updated_at = now()
  WHERE employer_id = v_inv.employer_id AND user_id = p_actor_id
    AND membership_status = 'invited' AND member_role = v_inv.invited_role;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending membership not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.employer_invitations SET invitation_status = 'accepted', updated_at = now()
  WHERE id = p_invitation_id;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,details)
  VALUES (p_actor_id,'employer_invitation_accepted','employer_invitation',p_invitation_id,
    jsonb_build_object('employer_id',v_inv.employer_id,'role',v_inv.invited_role));
  RETURN jsonb_build_object('employer_id',v_inv.employer_id,'member_role',v_inv.invited_role);
END;
$$;

REVOKE ALL ON FUNCTION public.employer_invitation_start(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.employer_invitation_finalize(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.employer_invitation_fail(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.employer_invitation_accept(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.employer_invitation_start(uuid,uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.employer_invitation_finalize(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.employer_invitation_fail(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.employer_invitation_accept(uuid,uuid) TO service_role;

COMMIT;
