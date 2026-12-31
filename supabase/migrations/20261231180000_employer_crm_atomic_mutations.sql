-- Atomic employer CRM mutations. This migration is PR-only and is NOT approved for production.
-- The Edge Function must authenticate the caller and enforce tenant permissions before RPC use.
BEGIN;

CREATE OR REPLACE FUNCTION public.employer_register_organization(
  p_actor_id uuid,
  p_legal_name text,
  p_display_name text,
  p_country_code text,
  p_website text DEFAULT NULL,
  p_region text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_industry text DEFAULT NULL,
  p_company_size text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org public.employer_organizations%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_legal_name IS NULL OR length(btrim(p_legal_name)) NOT BETWEEN 2 AND 200
     OR p_display_name IS NULL OR length(btrim(p_display_name)) NOT BETWEEN 2 AND 160
     OR p_country_code IS NULL THEN
    RAISE EXCEPTION 'Valid organisation details and actor are required' USING ERRCODE = '22023';
  END IF;
  IF p_website IS NOT NULL AND p_website !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'Website must be a valid HTTPS URL' USING ERRCODE = '22023';
  END IF;
  IF p_company_size IS NOT NULL AND p_company_size NOT IN ('1_10','11_50','51_200','201_500','501_1000','1000_plus') THEN
    RAISE EXCEPTION 'Invalid company size' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.employer_organizations
    (legal_name, display_name, country_code, website, region, city, industry, company_size, created_by)
  VALUES
    (btrim(p_legal_name), btrim(p_display_name), upper(btrim(p_country_code)),
     nullif(btrim(p_website), ''), nullif(btrim(p_region), ''), nullif(btrim(p_city), ''),
     nullif(btrim(p_industry), ''), p_company_size, p_actor_id)
  RETURNING * INTO v_org;

  INSERT INTO public.employer_memberships
    (employer_id, user_id, member_role, membership_status, invited_by)
  VALUES (v_org.id, p_actor_id, 'owner', 'active', p_actor_id);

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
  VALUES (p_actor_id, 'employer_organisation_registered', 'employer_organization', v_org.id,
    jsonb_build_object('verification_status', v_org.verification_status));

  RETURN jsonb_build_object(
    'id', v_org.id, 'legal_name', v_org.legal_name, 'display_name', v_org.display_name,
    'country_code', v_org.country_code, 'verification_status', v_org.verification_status,
    'created_at', v_org.created_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.employer_contact_save(
  p_actor_id uuid,
  p_employer_id uuid,
  p_contact_id uuid,
  p_contact_name text,
  p_email text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_job_title text DEFAULT NULL,
  p_is_primary boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_contact public.employer_contacts%ROWTYPE;
  v_role text;
BEGIN
  IF p_actor_id IS NULL OR p_employer_id IS NULL OR p_contact_name IS NULL
     OR length(btrim(p_contact_name)) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'Valid actor, organisation and contact name are required' USING ERRCODE = '22023';
  END IF;
  SELECT member_role INTO v_role
  FROM public.employer_memberships
  WHERE employer_id = p_employer_id AND user_id = p_actor_id AND membership_status = 'active';
  IF v_role IS NULL OR v_role NOT IN ('owner','admin','recruiter') THEN
    RAISE EXCEPTION 'Active employer contact-management permission is required' USING ERRCODE = '42501';
  END IF;
  -- Maintain the one-primary-contact invariant without a transient unique-index conflict.
  IF coalesce(p_is_primary, false) THEN
    UPDATE public.employer_contacts SET is_primary = false, updated_at = now()
    WHERE employer_id = p_employer_id AND is_primary = true
      AND (p_contact_id IS NULL OR id <> p_contact_id);
  END IF;
  IF p_email IS NOT NULL AND length(btrim(p_email)) NOT BETWEEN 5 AND 254 THEN
    RAISE EXCEPTION 'Contact email is invalid' USING ERRCODE = '22023';
  END IF;
  IF p_phone IS NOT NULL AND length(btrim(p_phone)) NOT BETWEEN 7 AND 40 THEN
    RAISE EXCEPTION 'Contact phone is invalid' USING ERRCODE = '22023';
  END IF;
  IF p_contact_id IS NULL THEN
    INSERT INTO public.employer_contacts
      (employer_id, contact_name, email, phone, job_title, is_primary, created_by)
    VALUES (p_employer_id, btrim(p_contact_name), nullif(btrim(p_email), ''),
      nullif(btrim(p_phone), ''), nullif(btrim(p_job_title), ''), coalesce(p_is_primary, false), p_actor_id)
    RETURNING * INTO v_contact;
  ELSE
    UPDATE public.employer_contacts
    SET contact_name = btrim(p_contact_name), email = nullif(btrim(p_email), ''),
        phone = nullif(btrim(p_phone), ''), job_title = nullif(btrim(p_job_title), ''),
        is_primary = coalesce(p_is_primary, false), updated_at = now()
    WHERE id = p_contact_id AND employer_id = p_employer_id
    RETURNING * INTO v_contact;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Contact not found in this organisation' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, details)
  VALUES (p_actor_id, CASE WHEN p_contact_id IS NULL THEN 'employer_contact_created' ELSE 'employer_contact_updated' END,
    'employer_contact', v_contact.id, jsonb_build_object('employer_id', p_employer_id, 'is_primary', v_contact.is_primary));

  RETURN jsonb_build_object(
    'id', v_contact.id, 'employer_id', v_contact.employer_id,
    'contact_name', v_contact.contact_name, 'email', v_contact.email,
    'phone', v_contact.phone, 'job_title', v_contact.job_title,
    'is_primary', v_contact.is_primary, 'updated_at', v_contact.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.employer_register_organization(uuid,text,text,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.employer_contact_save(uuid,uuid,uuid,text,text,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.employer_register_organization(uuid,text,text,text,text,text,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.employer_contact_save(uuid,uuid,uuid,text,text,text,text,boolean) TO service_role;

COMMIT;
