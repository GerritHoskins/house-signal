-- Deletion markers are dated and removed after 24 hours, well past the one-hour access-token
-- lifetime they guard against. Before this, a deleted account's ID was kept indefinitely.
-- Existing markers are dated at migration time, so they are removed 24 hours after it is applied.
alter table private.deleting_accounts add column created_at timestamptz not null default pg_catalog.now();

create or replace function private.require_actor() returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null then raise exception 'Sign in again.' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text, 0));
  -- Markers only need to outlive access tokens issued before the deletion; then the account ID is forgotten.
  delete from private.deleting_accounts where created_at < pg_catalog.now() - interval '24 hours';
  if not exists (select 1 from auth.users where id = v_actor)
     or exists (select 1 from private.deleting_accounts where user_id = v_actor) then
    raise exception 'Account is unavailable.' using errcode = '42501';
  end if;
  return v_actor;
end $$;

create or replace function public.hs_prepare_account_deletion(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_house_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  if exists(select 1 from public.households where owner_id = p_user_id) then
    raise exception 'Delete the household before deleting its owner account.' using errcode = '22023';
  end if;
  insert into private.deleting_accounts(user_id) values(p_user_id)
    on conflict (user_id) do update set created_at = pg_catalog.now();
  for v_house_id in select h.id from public.households h where exists(select 1 from public.activities a where a.household_id = h.id and a.actor_id = p_user_id)
    or exists(select 1 from public.household_members m where m.household_id = h.id and m.user_id = p_user_id) order by h.id for update of h
  loop
    update public.activities set actor_id = null, actor_name = 'Deleted member' where household_id = v_house_id and actor_id = p_user_id;
    delete from public.household_members where household_id = v_house_id and user_id = p_user_id;
    update public.households set revision = revision + 1 where id = v_house_id;
  end loop;
  update private.operation_receipts set actor_id = null where actor_id = p_user_id;
  delete from private.invite_attempts where user_id = p_user_id;
end $$;
