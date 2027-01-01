-- Native private employer CRM foundation for Job-Grid.
-- This migration is intentionally reviewed in GitHub only; do not apply to production
-- until the complete employer API, permission tests and rollout plan are approved.
BEGIN;

CREATE TABLE IF NOT EXISTS public.employer_organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name text NOT NULL CHECK (length(btrim(legal_name)) BETWEEN 2 AND 200),
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 2 AND 160),
  website text CHECK (website IS NULL OR website ~ '^https://[^[:space:]]+$'),
  country_code text NOT NULL REFERENCES public.country_options(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
  region text CHECK (region IS NULL OR length(region) <= 120),
  city text CHECK (city IS NULL OR length(city) <= 120),
  industry text CHECK (industry IS NULL OR length(industry) <= 120),
  company_size text CHECK (company_size IS NULL OR company_size IN
    ('1_10','11_50','51_200','201_500','501_1000','1000_plus')),
  verification_status text NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending','verified','rejected','suspended')),
  verification_note text CHECK (verification_note IS NULL OR length(verification_note) <= 3000),
  verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at timestamptz,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employer_verified_evidence CHECK (
    verification_status <> 'verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL)
  )
);
COMMENT ON TABLE public.employer_organizations IS
  'Private employer CRM organisations. Never expose company contact or verification data through public job APIs.';

CREATE TABLE IF NOT EXISTS public.employer_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id uuid NOT NULL REFERENCES public.employer_organizations(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  member_role text NOT NULL DEFAULT 'recruiter'
    CHECK (member_role IN ('owner','admin','recruiter','viewer')),
  membership_status text NOT NULL DEFAULT 'invited'
    CHECK (membership_status IN ('invited','active','suspended','revoked')),
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employer_id, user_id)
);
COMMENT ON TABLE public.employer_memberships IS
  'Employer-scoped access assignments. Membership never grants Job-Grid staff privileges.';

CREATE TABLE IF NOT EXISTS public.employer_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id uuid NOT NULL REFERENCES public.employer_organizations(id) ON DELETE RESTRICT,
  contact_name text NOT NULL CHECK (length(btrim(contact_name)) BETWEEN 2 AND 160),
  email text CHECK (email IS NULL OR length(btrim(email)) BETWEEN 5 AND 254),
  phone text CHECK (phone IS NULL OR length(btrim(phone)) BETWEEN 7 AND 40),
  job_title text CHECK (job_title IS NULL OR length(job_title) <= 120),
  is_primary boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.employer_contacts IS
  'Private employer contact details; accessible only through authorized server-side CRM workflows.';

CREATE UNIQUE INDEX IF NOT EXISTS employer_contacts_one_primary_idx
  ON public.employer_contacts(employer_id) WHERE is_primary;
CREATE INDEX IF NOT EXISTS employer_contacts_employer_idx
  ON public.employer_contacts(employer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS employer_memberships_user_status_idx
  ON public.employer_memberships(user_id, membership_status);
CREATE INDEX IF NOT EXISTS employer_organizations_status_created_idx
  ON public.employer_organizations(verification_status, created_at DESC);

-- Private association between a company and vacancies. Public job records remain unchanged.
CREATE TABLE IF NOT EXISTS public.employer_job_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employer_id uuid NOT NULL REFERENCES public.employer_organizations(id) ON DELETE RESTRICT,
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE RESTRICT,
  relationship_status text NOT NULL DEFAULT 'active'
    CHECK (relationship_status IN ('active','ended')),
  linked_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employer_id, job_id)
);
COMMENT ON TABLE public.employer_job_links IS
  'Private employer-to-vacancy relationship; does not grant permission to edit or publish vacancies.';

CREATE INDEX IF NOT EXISTS employer_job_links_job_idx
  ON public.employer_job_links(job_id, relationship_status);

-- No browser role receives direct table access. Trusted Edge Functions must authenticate
-- the user, check staff role or active employer membership, enforce organisation scope,
-- and write an audit record before returning or changing private CRM data.
ALTER TABLE public.employer_organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employer_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employer_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employer_job_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.employer_organizations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.employer_memberships FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.employer_contacts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.employer_job_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.employer_organizations TO service_role;
GRANT ALL ON TABLE public.employer_memberships TO service_role;
GRANT ALL ON TABLE public.employer_contacts TO service_role;
GRANT ALL ON TABLE public.employer_job_links TO service_role;

COMMIT;
