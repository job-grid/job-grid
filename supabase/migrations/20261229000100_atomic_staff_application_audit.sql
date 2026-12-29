-- Draft for isolated staging only. Do not apply to production as part of migration prep.
-- The Worker must verify the JWT, derive p_actor_id from its verified subject,
-- and enforce the matching capability before invoking these service-role-only RPCs.
-- These functions repeat the role check so a service-role caller cannot accidentally
-- write an audit record on behalf of a user without the required database role.

create or replace function public.manager_staff_application_set_status(
  p_actor_id uuid,
  p_application_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_actor_id is null or p_application_id is null then
    raise exception using errcode = '22023', message = 'actor_and_application_required';
  end if;

  if p_status is null or p_status not in (
    'submitted', 'under_review', 'shortlisted', 'matched', 'referred',
    'interview', 'placed', 'rejected', 'withdrawn'
  ) then
    raise exception using errcode = '22023', message = 'invalid_application_status';
  end if;

  if not exists (
    select 1
    from public.staff_roles sr
    where sr.user_id = p_actor_id
      and sr.role in ('reviewer', 'publisher', 'system_admin')
  ) then
    raise exception using errcode = '42501', message = 'staff_status_permission_required';
  end if;

  update public.candidate_applications
     set status = p_status,
         updated_at = pg_catalog.now()
   where id = p_application_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'application_not_found';
  end if;

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, details
  ) values (
    p_actor_id,
    'candidate_application_status_changed',
    'candidate_application',
    p_application_id::text,
    pg_catalog.jsonb_build_object('status', p_status)
  );
end;
$function$;

create or replace function public.manager_staff_application_add_note(
  p_actor_id uuid,
  p_application_id uuid,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_actor_id is null or p_application_id is null then
    raise exception using errcode = '22023', message = 'actor_and_application_required';
  end if;

  if p_note is null or pg_catalog.length(pg_catalog.btrim(p_note)) < 1
     or pg_catalog.length(pg_catalog.btrim(p_note)) > 5000 then
    raise exception using errcode = '22023', message = 'invalid_internal_note';
  end if;

  if not exists (
    select 1
    from public.staff_roles sr
    where sr.user_id = p_actor_id
      and sr.role in ('reviewer', 'system_admin')
  ) then
    raise exception using errcode = '42501', message = 'staff_note_permission_required';
  end if;

  insert into public.candidate_application_notes (
    application_id, author_id, note
  ) values (
    p_application_id, p_actor_id, pg_catalog.btrim(p_note)
  );

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, details
  ) values (
    p_actor_id,
    'candidate_internal_note_added',
    'candidate_application',
    p_application_id::text,
    '{}'::jsonb
  );
end;
$function$;

revoke all on function public.manager_staff_application_set_status(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.manager_staff_application_add_note(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.manager_staff_application_set_status(uuid, uuid, text) to service_role;
grant execute on function public.manager_staff_application_add_note(uuid, uuid, text) to service_role;

-- Read a candidate application and write its access audit event atomically.
-- Only the Worker invokes this service-role-only function after verifying the JWT.
create or replace function public.manager_staff_application_read_detail(
  p_actor_id uuid,
  p_application_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_application jsonb;
begin
  if p_actor_id is null or p_application_id is null then
    raise exception using errcode = '22023', message = 'actor_and_application_required';
  end if;

  if not exists (
    select 1 from public.staff_roles sr
    where sr.user_id = p_actor_id
      and sr.role in ('reviewer', 'publisher', 'system_admin', 'auditor')
  ) then
    raise exception using errcode = '42501', message = 'staff_application_read_permission_required';
  end if;

  select pg_catalog.jsonb_build_object(
    'id', ca.id,
    'job_id', ca.job_id,
    'full_name', ca.full_name,
    'email', ca.email,
    'phone', ca.phone,
    'country_code', ca.country_code,
    'city', ca.city,
    'preferred_destinations', ca.preferred_destinations,
    'experience_summary', ca.experience_summary,
    'skills', ca.skills,
    'status', ca.status,
    'submitted_at', ca.submitted_at,
    'updated_at', ca.updated_at,
    'has_cv', (ca.cv_storage_path is not null and ca.cv_storage_path <> '')
  )
  into v_application
  from public.candidate_applications ca
  where ca.id = p_application_id;

  if v_application is null then
    raise exception using errcode = 'P0002', message = 'application_not_found';
  end if;

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, details
  ) values (
    p_actor_id,
    'candidate_application_detail_viewed',
    'candidate_application',
    p_application_id::text,
    '{}'::jsonb
  );

  return v_application;
end;
$function$;

revoke all on function public.manager_staff_application_read_detail(uuid, uuid) from public, anon, authenticated;
grant execute on function public.manager_staff_application_read_detail(uuid, uuid) to service_role;
