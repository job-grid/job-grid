-- Disposable PostgreSQL 17 fixture only. Mirrors the relevant production columns,
-- constraints and role relationships; contains synthetic identities and no real data.

CREATE TABLE public.staff_roles (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role = ANY (ARRAY['system_admin','source_admin','collector','reviewer','publisher','auditor']::text[])),
  granted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE public.candidate_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'submitted'
    CHECK (status = ANY (ARRAY['submitted','under_review','shortlisted','matched','referred','interview','placed','rejected','withdrawn']::text[])),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.candidate_application_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.candidate_applications(id) ON DELETE RESTRICT,
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  note text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 2 AND 120),
  entity_type text NOT NULL CHECK (length(btrim(entity_type)) BETWEEN 2 AND 120),
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO auth.users(id) VALUES
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333');

INSERT INTO public.staff_roles(user_id, role) VALUES
  ('11111111-1111-4111-8111-111111111111', 'reviewer'),
  ('22222222-2222-4222-8222-222222222222', 'publisher');

INSERT INTO public.candidate_applications(id, status) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'submitted'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'submitted');
