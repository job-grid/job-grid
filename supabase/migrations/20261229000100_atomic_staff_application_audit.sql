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
