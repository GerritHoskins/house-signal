-- All accepted mutations and snapshots serialize on the household row. A revision
-- therefore describes a committed prefix, unlike a standalone sequence number.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  owner_id uuid not null references auth.users(id) on delete restrict,
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default now()
);
create table public.household_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 80),
  role text not null check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  unique (household_id, user_id)
);
create index household_members_household_idx on public.household_members(household_id);
create table public.cards (
  id uuid primary key,
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  kind text not null check (kind in ('event','last_done','laundry')),
  preset text not null check (preset in ('custom','plants','trash','laundry')),
  action_label text not null check (char_length(action_label) between 1 and 40),
  freshness_hours integer check (freshness_hours between 1 and 8760),
  revision bigint not null,
  cycle_id uuid,
  phase text not null default 'idle' check (phase in ('idle','started','finished','removed')),
  unique (household_id, id),
  check ((preset = 'custom' and kind in ('event','last_done')) or
    (preset = 'plants' and kind = 'last_done') or
    (preset = 'trash' and kind = 'event') or (preset = 'laundry' and kind = 'laundry'))
);
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null,
  household_id uuid not null references public.households(id) on delete cascade,
  card_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  action text not null check (action in ('done','started','finished','removed','corrected','dismissed')),
  source text not null default 'human' check (source = 'human'),
  event_at timestamptz not null,
  accepted_at timestamptz not null default clock_timestamp(),
  revision bigint not null,
  cycle_id uuid,
  target_id uuid,
  status text not null check (status in ('accepted','conflict')),
  reason text,
  foreign key (household_id, card_id) references public.cards(household_id, id) on delete cascade,
  unique (household_id, id),
  unique (household_id, operation_id),
  foreign key (household_id, target_id) references public.activities(household_id, id),
  unique (household_id, revision)
);
create index activities_card_revision_idx on public.activities(card_id, revision desc);
create index activities_actor_idx on public.activities(actor_id);
create index activities_target_idx on public.activities(target_id) where target_id is not null;
create table private.operation_receipts (
  household_id uuid not null references public.households(id) on delete cascade,
  operation_id uuid not null,
  actor_id uuid,
  payload jsonb not null,
  result jsonb not null,
  primary key (household_id, operation_id)
);
create table private.invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  token_hash bytea not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create index invitations_household_idx on private.invitations(household_id);
create table private.invite_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null
);
create table private.deleting_accounts (user_id uuid primary key);

-- Serializing per actor also closes create/join/account-deletion races.
create function private.require_actor() returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null then raise exception 'Sign in again.' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text, 0));
  if not exists (select 1 from auth.users where id = v_actor)
     or exists (select 1 from private.deleting_accounts where user_id = v_actor) then
    raise exception 'Account is unavailable.' using errcode = '42501';
  end if;
  return v_actor;
end $$;

create function public.hs_is_member(p_household_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m
    where m.household_id = p_household_id and m.user_id = auth.uid())
    and not exists (select 1 from private.deleting_accounts d where d.user_id = auth.uid());
$$;
create function private.lock_household(p_household_id uuid, p_actor uuid) returns public.households
language plpgsql security definer set search_path = '' as $$
declare v_house public.households;
begin
  select * into v_house from public.households where id = p_household_id for update;
  if not found or not exists (select 1 from public.household_members
    where household_id = p_household_id and user_id = p_actor) then
    raise exception 'Household access has ended.' using errcode = '42501';
  end if;
  return v_house;
end $$;

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.cards enable row level security;
alter table public.activities enable row level security;
create policy household_read on public.households for select to authenticated using (public.hs_is_member(id));
create policy member_read on public.household_members for select to authenticated using (public.hs_is_member(household_id));
create policy card_read on public.cards for select to authenticated using (public.hs_is_member(household_id));
create policy activity_read on public.activities for select to authenticated using (public.hs_is_member(household_id));
revoke all on public.households, public.household_members, public.cards, public.activities from anon, authenticated;
grant select on public.households, public.household_members, public.cards, public.activities to authenticated;

create function public.hs_current_household() returns uuid language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_id uuid;
begin
  select household_id into v_id from public.household_members where user_id = v_actor;
  return v_id;
end $$;

create function public.hs_create_household(p_name text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_id uuid;
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80 or
     p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 80 then
    raise exception 'Use a household name and display name of 1 to 80 characters.' using errcode = '22023';
  end if;
  if exists (select 1 from public.household_members where user_id = v_actor) then
    raise exception 'Already in a household.' using errcode = '22023';
  end if;
  insert into public.households(name, owner_id) values (btrim(p_name), v_actor) returning id into v_id;
  insert into public.household_members(user_id, household_id, display_name, role)
    values (v_actor, v_id, btrim(p_display_name), 'owner');
  return v_id;
end $$;

create function public.hs_create_invite(p_household_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_house public.households;
  v_token text; v_id uuid; v_expiry timestamptz := clock_timestamp() + interval '24 hours';
begin
  v_house := private.lock_household(p_household_id, v_actor);
  if v_house.owner_id <> v_actor then raise exception 'Only the owner can invite.' using errcode = '42501'; end if;
  if (select count(*) from public.household_members where household_id = p_household_id) >= 2 then
    raise exception 'This household already has two adults.' using errcode = '22023';
  end if;
  if (select count(*) from private.invitations where household_id = p_household_id
      and created_at > clock_timestamp() - interval '1 hour') >= 5 then
    raise exception 'Invitation limit reached. Try again in an hour.' using errcode = '22023';
  end if;
  update private.invitations set revoked_at = clock_timestamp()
    where household_id = p_household_id and consumed_at is null and revoked_at is null;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.invitations(household_id, token_hash, expires_at)
    values (p_household_id, extensions.digest(v_token, 'sha256'), v_expiry) returning id into v_id;
  return jsonb_build_object('id', v_id, 'token', v_token, 'expiresAt', v_expiry);
end $$;

create function public.hs_revoke_invites(p_household_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_house public.households;
begin
  v_house := private.lock_household(p_household_id, v_actor);
  if v_house.owner_id <> v_actor then raise exception 'Only the owner can revoke invitations.' using errcode = '42501'; end if;
  update private.invitations set revoked_at = clock_timestamp()
    where household_id = p_household_id and consumed_at is null and revoked_at is null;
end $$;

-- Invalid attempts return NULL, rather than raising, so the throttle survives
-- the transaction. The client treats NULL as an invalid/expired invitation.
create function public.hs_accept_invite(p_token text, p_display_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_inv private.invitations;
  v_attempt private.invite_attempts; v_house_id uuid;
begin
  if p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 80 then
    raise exception 'Use a display name of 1 to 80 characters.' using errcode = '22023';
  end if;
  if exists (select 1 from public.household_members where user_id = v_actor) then
    raise exception 'Already in a household.' using errcode = '22023';
  end if;
  insert into private.invite_attempts(user_id, window_start, attempts) values (v_actor, clock_timestamp(), 1)
    on conflict (user_id) do update set
      attempts = case when private.invite_attempts.window_start < clock_timestamp() - interval '1 hour' then 1 else private.invite_attempts.attempts + 1 end,
      window_start = case when private.invite_attempts.window_start < clock_timestamp() - interval '1 hour' then clock_timestamp() else private.invite_attempts.window_start end
    returning * into v_attempt;
  if v_attempt.attempts > 10 or p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select household_id into v_house_id from private.invitations where token_hash = extensions.digest(p_token, 'sha256');
  if v_house_id is null then return null; end if;
  perform 1 from public.households where id = v_house_id for update;
  if not found then return null; end if;
  select * into v_inv from private.invitations where token_hash = extensions.digest(p_token, 'sha256') for update;
  if not found or v_inv.revoked_at is not null or v_inv.consumed_at is not null or v_inv.expires_at <= clock_timestamp()
     or (select count(*) from public.household_members where household_id = v_house_id) >= 2 then return null; end if;
  insert into public.household_members(user_id, household_id, display_name, role)
    values (v_actor, v_house_id, btrim(p_display_name), 'member');
  update private.invitations set consumed_at = clock_timestamp() where id = v_inv.id;
  update public.households set revision = revision + 1 where id = v_house_id;
  return v_house_id;
end $$;

create function public.hs_apply_operation(p_operation jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_actor(); v_actor_name text;
  v_house_id uuid; v_op_id uuid; v_kind text; v_payload jsonb;
  v_house public.households; v_receipt private.operation_receipts; v_card public.cards;
  v_card_id uuid; v_expected bigint; v_action text; v_event_at timestamptz;
  v_cycle uuid; v_target public.activities; v_previous public.activities; v_latest uuid;
  v_revision bigint; v_reason text; v_status text := 'accepted'; v_result jsonb;
  v_name text; v_label text; v_card_kind text; v_preset text; v_freshness integer;
begin
  if jsonb_typeof(p_operation) <> 'object' or p_operation is null or
     p_operation - array['id','householdId','kind','payload'] <> '{}'::jsonb then
    raise exception 'Invalid operation envelope.' using errcode = '22023';
  end if;
  v_house_id := (p_operation->>'householdId')::uuid;
  v_op_id := (p_operation->>'id')::uuid;
  if v_house_id is null or v_op_id is null then raise exception 'Missing operation identifiers.' using errcode = '22023'; end if;
  v_house := private.lock_household(v_house_id, v_actor);
  select * into v_receipt from private.operation_receipts where household_id = v_house_id and operation_id = v_op_id;
  if found then
    if v_receipt.payload <> p_operation or v_receipt.actor_id is distinct from v_actor then
      return jsonb_build_object('status','rejected','operationId',v_op_id,'reason','Operation ID was already used for a different request.','revision',null);
    end if;
    return v_receipt.result;
  end if;
  select display_name into v_actor_name from public.household_members where user_id = v_actor;
  v_kind := p_operation->>'kind'; v_payload := p_operation->'payload';
  -- Validation errors become durable rejection receipts, not lost HTTP errors.
  begin
    if jsonb_typeof(v_payload) <> 'object' or v_payload is null then raise exception 'Invalid operation payload.' using errcode = '22023'; end if;
    if v_kind = 'card.upsert' then
      if v_payload - array['id','name','kind','preset','actionLabel','freshnessHours','expectedRevision'] <> '{}'::jsonb then
        raise exception 'Unsupported card fields.' using errcode = '22023';
      end if;
      v_card_id := (v_payload->>'id')::uuid; v_name := btrim(v_payload->>'name');
      v_label := btrim(v_payload->>'actionLabel'); v_card_kind := v_payload->>'kind'; v_preset := v_payload->>'preset';
      v_expected := (v_payload->>'expectedRevision')::bigint; v_freshness := (v_payload->>'freshnessHours')::integer;
      if v_card_id is null or v_name is null or char_length(v_name) not between 1 and 80 or
        v_label is null or char_length(v_label) not between 1 and 40 or
        v_card_kind is null or v_card_kind not in ('event','last_done','laundry') or
        v_preset is null or not ((v_preset = 'custom' and v_card_kind in ('event','last_done')) or
          (v_preset = 'plants' and v_card_kind = 'last_done') or (v_preset = 'trash' and v_card_kind = 'event') or
          (v_preset = 'laundry' and v_card_kind = 'laundry')) or
        (v_freshness is not null and v_freshness not between 1 and 8760) then
        raise exception 'Unsupported card configuration.' using errcode = '22023';
      end if;
      select * into v_card from public.cards where id = v_card_id and household_id = v_house_id;
      if found then
        if v_expected is distinct from v_card.revision then raise exception 'Card changed. Refresh before editing.' using errcode = '22023'; end if;
        if v_card.kind <> v_card_kind or v_card.preset <> v_preset then raise exception 'Card semantics cannot be changed.' using errcode = '22023'; end if;
      elsif v_expected is not null or exists (select 1 from public.cards where id = v_card_id) then
        raise exception 'Card is unavailable.' using errcode = '22023';
      end if;
      update public.households set revision = revision + 1 where id = v_house_id returning revision into v_revision;
      insert into public.cards(id,household_id,name,kind,preset,action_label,freshness_hours,revision)
        values(v_card_id,v_house_id,v_name,v_card_kind,v_preset,v_label,v_freshness,v_revision)
        on conflict (id) do update set name=excluded.name, action_label=excluded.action_label,
          freshness_hours=excluded.freshness_hours, revision=excluded.revision;
    elsif v_kind in ('report','correct','resolve') then
      if (v_kind = 'report' and v_payload - array['cardId','action','eventAt','cycleId','expectedRevision'] <> '{}'::jsonb) or
        (v_kind <> 'report' and v_payload - array['cardId','targetId','eventAt','expectedRevision'] <> '{}'::jsonb) then
        raise exception 'Unsupported report fields.' using errcode = '22023';
      end if;
      v_card_id := (v_payload->>'cardId')::uuid;
      select * into v_card from public.cards where id = v_card_id and household_id = v_house_id;
      if not found then raise exception 'Card is unavailable.' using errcode = '22023'; end if;
      v_event_at := (v_payload->>'eventAt')::timestamptz; v_expected := (v_payload->>'expectedRevision')::bigint;
      if v_event_at is null or not isfinite(v_event_at) or v_event_at < '2000-01-01'::timestamptz or v_event_at > '2200-01-01'::timestamptz then
        raise exception 'Invalid event time. Check this phone clock.' using errcode = '22023';
      end if;
      if v_kind = 'report' then
        v_action := v_payload->>'action'; v_cycle := (v_payload->>'cycleId')::uuid;
        if v_card.kind <> 'laundry' then
          if v_action is distinct from 'done' or v_cycle is not null then raise exception 'This card accepts an explicit done report.' using errcode = '22023'; end if;
        else
          if v_action is null or v_action not in ('started','finished','removed') or v_cycle is null then
            raise exception 'Laundry requires a cycle and a supported transition.' using errcode = '22023';
          end if;
          if v_expected is distinct from v_card.revision then v_reason := 'Laundry changed before this report was shared.';
          elsif v_action = 'started' and (v_card.phase not in ('idle','removed') or exists(
              select 1 from public.activities where household_id = v_house_id and card_id = v_card_id and cycle_id = v_cycle)) then
            v_reason := 'Start requires a new cycle after the previous cycle was removed.';
          elsif v_action = 'finished' and (v_card.phase <> 'started' or v_cycle is distinct from v_card.cycle_id) then
            v_reason := 'Finish requires the current started cycle.';
          elsif v_action = 'removed' and (v_card.phase <> 'finished' or v_cycle is distinct from v_card.cycle_id) then
            v_reason := 'Removal requires the current finished cycle.';
          end if;
          if v_reason is not null then v_status := 'conflict'; end if;
        end if;
      else
        select * into v_target from public.activities where id = (v_payload->>'targetId')::uuid
          and household_id = v_house_id and card_id = v_card_id;
        if not found then raise exception 'Target report is unavailable.' using errcode = '22023'; end if;
        if v_target.action in ('corrected','dismissed') or exists(select 1 from public.activities where target_id = v_target.id) then
          raise exception 'This report has already been corrected or resolved.' using errcode = '22023';
        end if;
        v_cycle := v_target.cycle_id;
        if v_kind = 'resolve' then
          if v_target.status <> 'conflict' then raise exception 'Only a conflicting report can be dismissed.' using errcode = '22023'; end if;
          v_action := 'dismissed';
        else
          if v_target.status <> 'accepted' then raise exception 'Dismiss a conflict instead of correcting it.' using errcode = '22023'; end if;
          v_action := 'corrected';
          if v_card.kind = 'laundry' then
            if v_expected is distinct from v_card.revision then raise exception 'Laundry changed. Refresh before correcting.' using errcode = '22023'; end if;
            select a.id into v_latest from public.activities a where a.card_id = v_card_id and a.status = 'accepted'
              and a.action in ('started','finished','removed') and not exists(select 1 from public.activities c where c.target_id = a.id)
              order by a.revision desc limit 1;
            if v_target.id is distinct from v_latest then raise exception 'Undo later laundry transitions first.' using errcode = '22023'; end if;
          end if;
        end if;
      end if;
      update public.households set revision = revision + 1 where id = v_house_id returning revision into v_revision;
      insert into public.activities(operation_id,household_id,card_id,actor_id,actor_name,action,event_at,revision,cycle_id,target_id,status,reason)
        values(v_op_id,v_house_id,v_card_id,v_actor,v_actor_name,v_action,v_event_at,v_revision,v_cycle,v_target.id,v_status,v_reason);
      if v_card.kind = 'laundry' and v_status = 'accepted' and v_kind = 'report' then
        update public.cards set phase = v_action, cycle_id = v_cycle, revision = v_revision where id = v_card_id;
      elsif v_card.kind = 'laundry' and v_kind = 'correct' then
        select a.* into v_previous from public.activities a where a.card_id = v_card_id and a.status = 'accepted'
          and a.action in ('started','finished','removed') and not exists(select 1 from public.activities c where c.target_id = a.id)
          order by a.revision desc limit 1;
        update public.cards set phase = coalesce(v_previous.action,'idle'), cycle_id = v_previous.cycle_id,
          revision = v_revision where id = v_card_id;
      end if;
    else raise exception 'Unsupported operation.' using errcode = '22023';
    end if;
  exception when data_exception or check_violation or not_null_violation then
    v_status := 'rejected'; v_reason := SQLERRM; v_revision := null;
  end;
  v_result := jsonb_build_object('status',v_status,'operationId',v_op_id,'reason',v_reason,'revision',v_revision);
  insert into private.operation_receipts(household_id,operation_id,actor_id,payload,result) values(v_house_id,v_op_id,v_actor,p_operation,v_result);
  return v_result;
end $$;

create function public.hs_snapshot(p_household_id uuid, p_cursor bigint default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_house public.households; v_cards jsonb; v_members jsonb; v_activities jsonb;
begin
  v_house := private.lock_household(p_household_id, v_actor);
  select coalesce(jsonb_agg(jsonb_build_object('id',user_id,'displayName',display_name,'role',role) order by joined_at, user_id),'[]')
    into v_members from public.household_members where household_id = p_household_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'householdId',household_id,'name',name,'kind',kind,'preset',preset,
      'actionLabel',action_label,'freshnessHours',freshness_hours,'revision',revision,'cycleId',cycle_id,'phase',phase) order by name,id),'[]')
    into v_cards from public.cards where household_id = p_household_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'operationId',operation_id,'householdId',household_id,'cardId',card_id,
      'actorId',actor_id,'actorName',actor_name,'action',action,'source',source,'eventAt',event_at,'acceptedAt',accepted_at,
      'revision',revision,'cycleId',cycle_id,'targetId',target_id,'status',status,'reason',reason) order by revision),'[]')
    into v_activities from public.activities where household_id = p_household_id;
  return jsonb_build_object('household',jsonb_build_object('id',v_house.id,'name',v_house.name,'ownerId',v_house.owner_id,'revision',v_house.revision),
    'members',v_members,'cards',v_cards,'activities',v_activities,'cursor',v_house.revision,'serverTime',clock_timestamp());
end $$;

create function public.hs_export(p_household_id uuid) returns jsonb
language sql security definer set search_path = '' as $$ select public.hs_snapshot(p_household_id, 0); $$;

create function public.hs_remove_member(p_household_id uuid, p_member_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_house public.households;
begin
  v_house := private.lock_household(p_household_id, v_actor);
  if p_member_id = v_house.owner_id then raise exception 'The owner must delete the household instead of leaving it.' using errcode = '22023'; end if;
  if v_actor <> v_house.owner_id and v_actor is distinct from p_member_id then raise exception 'Only the owner can remove another member.' using errcode = '42501'; end if;
  delete from public.household_members where household_id = p_household_id and user_id = p_member_id;
  if not found then raise exception 'Member is unavailable.' using errcode = '22023'; end if;
  update private.invitations set revoked_at = clock_timestamp() where household_id = p_household_id and consumed_at is null and revoked_at is null;
  update public.households set revision = revision + 1 where id = p_household_id;
end $$;

create function public.hs_delete_household(p_household_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_house public.households;
begin
  v_house := private.lock_household(p_household_id, v_actor);
  if v_actor <> v_house.owner_id then raise exception 'Only the owner can delete the household.' using errcode = '42501'; end if;
  delete from public.households where id = p_household_id;
end $$;

-- Only service_role can run this helper, after the Edge function validates the
-- caller JWT with Auth. The deletion marker prevents JWT replay during retries.
create function public.hs_prepare_account_deletion(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_house_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 0));
  if exists(select 1 from public.households where owner_id = p_user_id) then
    raise exception 'Delete the household before deleting its owner account.' using errcode = '22023';
  end if;
  insert into private.deleting_accounts(user_id) values(p_user_id) on conflict do nothing;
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

revoke all on all tables in schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function public.hs_is_member(uuid), public.hs_current_household(),
  public.hs_create_household(text,text), public.hs_create_invite(uuid), public.hs_revoke_invites(uuid),
  public.hs_accept_invite(text,text), public.hs_apply_operation(jsonb), public.hs_snapshot(uuid,bigint),
  public.hs_export(uuid), public.hs_remove_member(uuid,uuid), public.hs_delete_household(uuid),
  public.hs_prepare_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.hs_is_member(uuid), public.hs_current_household(),
  public.hs_create_household(text,text), public.hs_create_invite(uuid), public.hs_revoke_invites(uuid),
  public.hs_accept_invite(text,text), public.hs_apply_operation(jsonb), public.hs_snapshot(uuid,bigint),
  public.hs_export(uuid), public.hs_remove_member(uuid,uuid), public.hs_delete_household(uuid) to authenticated;
grant execute on function public.hs_prepare_account_deletion(uuid) to service_role;

-- Only this minimal row is a Realtime signal. Clients always pull an authorized
-- complete snapshot; event payloads, tokens and receipts are not broadcast.
do $$ begin
  if exists(select 1 from pg_publication where pubname = 'supabase_realtime') and not exists(
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'households') then
    alter publication supabase_realtime add table public.households;
  end if;
end $$;
