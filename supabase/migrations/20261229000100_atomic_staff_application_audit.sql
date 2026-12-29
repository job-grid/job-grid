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


-- Return one bounded, deterministically ordered application page and record
-- the list access in the same transaction. The cursor keys are supplied only
-- after the Worker validates the opaque API cursor.
create or replace function public.manager_staff_application_list_page(
  p_actor_id uuid,
  p_limit integer,
  p_cursor_submitted_at timestamptz default null,
  p_cursor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_rows jsonb;
  v_count integer;
  v_has_more boolean;
begin
  if p_actor_id is null or p_limit is null or p_limit < 1 or p_limit > 50
     or ((p_cursor_submitted_at is null) <> (p_cursor_id is null)) then
    raise exception using errcode = '22023', message = 'invalid_application_page_request';
  end if;

  if not exists (
    select 1 from public.staff_roles sr
    where sr.user_id = p_actor_id
      and sr.role in ('reviewer', 'publisher', 'system_admin', 'auditor')
  ) then
    raise exception using errcode = '42501', message = 'staff_application_read_permission_required';
  end if;

  select
    coalesce(pg_catalog.jsonb_agg(q.application order by q.submitted_at desc, q.id desc), '[]'::jsonb),
    pg_catalog.count(*)
  into v_rows, v_count
  from (
    select
      ca.submitted_at,
      ca.id,
      pg_catalog.jsonb_build_object(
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
      ) as application
    from public.candidate_applications ca
    where p_cursor_submitted_at is null
       or (ca.submitted_at, ca.id) < (p_cursor_submitted_at, p_cursor_id)
    order by ca.submitted_at desc, ca.id desc
    limit (p_limit + 1)
  ) q;

  v_has_more := v_count > p_limit;
  if v_has_more then
    select coalesce(
      pg_catalog.jsonb_agg(item order by ordinal),
      '[]'::jsonb
    )
    into v_rows
    from pg_catalog.jsonb_array_elements(v_rows) with ordinality as x(item, ordinal)
    where ordinal <= p_limit;
  end if;

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, details
  ) values (
    p_actor_id,
    'candidate_application_list_viewed',
    'candidate_application',
    null,
    pg_catalog.jsonb_build_object(
      'page_size', p_limit,
      'returned_count', pg_catalog.jsonb_array_length(v_rows),
      'has_more', v_has_more
    )
  );

  return pg_catalog.jsonb_build_object(
    'applications', v_rows,
    'has_more', v_has_more
  );
end;
$function$;

revoke all on function public.manager_staff_application_list_page(uuid, integer, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.manager_staff_application_list_page(uuid, integer, timestamptz, uuid) to service_role;
