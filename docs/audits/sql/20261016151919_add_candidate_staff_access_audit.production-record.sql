-- Historical production migration record recovered read-only from
-- supabase_migrations.schema_migrations for project tnrdovdhlwitjzecduxa.
-- Version: 20261016151919
-- Name: add_candidate_staff_access_audit
-- This file is archival evidence, NOT an executable repository migration.
-- The active clean-database schema already creates equivalent staff_roles
-- and audit_logs tables in 20261014190000_add_verified_international_job_workflow.sql.

BEGIN;
CREATE TABLE public.staff_roles (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('system_admin','source_admin','collector','reviewer','publisher','auditor')),
  granted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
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
CREATE INDEX audit_logs_entity_idx ON public.audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX audit_logs_actor_idx ON public.audit_logs(actor_id, created_at DESC);
ALTER TABLE public.staff_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.staff_roles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
COMMIT;
