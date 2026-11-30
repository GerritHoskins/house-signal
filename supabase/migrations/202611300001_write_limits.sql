-- Bound what an authenticated account can write.
--   * A request larger than 4 kB is refused before anything is read or stored.
--   * Each account may apply at most 1000 operations an hour.
--   * A household holds at most 50 cards and 100000 history entries.
--   * Receipts keep a SHA-256 of the request instead of the request itself, so idempotent
--     retries and reused-ID detection still work while receipts stay small and hold no
--     household wording. Receipts are not pruned: removing one would let a retried
--     operation be evaluated a second time.
--   * A new card never overwrites a card with the same ID in another household.
--
-- Dropping operation_receipts.payload is not reversible.
alter table private.operation_receipts add column payload_hash bytea;
update private.operation_receipts set payload_hash = extensions.digest(payload::text, 'sha256');
alter table private.operation_receipts alter column payload_hash set not null;
alter table private.operation_receipts add constraint operation_receipts_hash_length check (octet_length(payload_hash) = 32);
alter table private.operation_receipts drop column payload;

create table private.operation_windows (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  operations integer not null check (operations > 0)
);
revoke all on private.operation_windows from public, anon, authenticated;

create or replace function public.hs_apply_operation(p_operation jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_actor(); v_actor_name text;
  v_house_id uuid; v_op_id uuid; v_kind text; v_payload jsonb;
  v_house public.households; v_receipt private.operation_receipts; v_card public.cards;
  v_card_id uuid; v_expected bigint; v_action text; v_event_at timestamptz;
  v_cycle uuid; v_target public.activities; v_previous public.activities; v_latest uuid;
  v_revision bigint; v_reason text; v_status text := 'accepted'; v_result jsonb;
  v_name text; v_label text; v_card_kind text; v_preset text; v_freshness integer;
  v_hash bytea; v_count integer;
begin
  -- Refuse before anything is read or stored. A real client request is well under 1 kB.
  if octet_length(p_operation::text) > 4096 then
    raise exception 'This change is too large to share.' using errcode = '22023';
  end if;
  -- require_actor holds the per-actor lock, so the counter cannot race. A refusal rolls the
  -- increment back, which keeps the counter at the limit until the window passes.
  insert into private.operation_windows as w (user_id, window_start, operations) values (v_actor, clock_timestamp(), 1)
    on conflict (user_id) do update set
      operations = case when w.window_start < clock_timestamp() - interval '1 hour' then 1 else w.operations + 1 end,
      window_start = case when w.window_start < clock_timestamp() - interval '1 hour' then clock_timestamp() else w.window_start end
    returning w.operations into v_count;
  if v_count > 1000 then
    raise exception 'Too many changes at once. Wait a while and try again.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_operation) <> 'object' or p_operation is null or
     p_operation - array['id','householdId','kind','payload'] <> '{}'::jsonb then
    raise exception 'Invalid operation envelope.' using errcode = '22023';
  end if;
  v_house_id := (p_operation->>'householdId')::uuid;
  v_op_id := (p_operation->>'id')::uuid;
  if v_house_id is null or v_op_id is null then raise exception 'Missing operation identifiers.' using errcode = '22023'; end if;
  v_house := private.lock_household(v_house_id, v_actor);
  v_hash := extensions.digest(p_operation::text, 'sha256');
  select * into v_receipt from private.operation_receipts where household_id = v_house_id and operation_id = v_op_id;
  if found then
    if v_receipt.payload_hash <> v_hash or v_receipt.actor_id is distinct from v_actor then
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
        update public.households set revision = revision + 1 where id = v_house_id returning revision into v_revision;
        update public.cards set name = v_name, action_label = v_label, freshness_hours = v_freshness, revision = v_revision
          where id = v_card_id and household_id = v_house_id;
      else
        if v_expected is not null or exists (select 1 from public.cards where id = v_card_id) then
          raise exception 'Card is unavailable.' using errcode = '22023';
        end if;
        if (select count(*) from public.cards where household_id = v_house_id) >= 50 then
          raise exception 'This household already has 50 cards, the most it can hold.' using errcode = '22023';
        end if;
        update public.households set revision = revision + 1 where id = v_house_id returning revision into v_revision;
        -- Card IDs are unique across households. A concurrent insert of the same ID elsewhere
        -- must never be overwritten: nothing is written and the card is reported unavailable.
        insert into public.cards(id,household_id,name,kind,preset,action_label,freshness_hours,revision)
          values(v_card_id,v_house_id,v_name,v_card_kind,v_preset,v_label,v_freshness,v_revision)
          on conflict (id) do nothing;
        if not found then raise exception 'Card is unavailable.' using errcode = '22023'; end if;
      end if;
    elsif v_kind in ('report','correct','resolve') then
      if (v_kind = 'report' and v_payload - array['cardId','cardName','action','actionLabel','eventAt','cycleId','expectedRevision'] <> '{}'::jsonb) or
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
        v_label := v_payload->>'actionLabel';
        v_name := v_payload->>'cardName';
        if jsonb_typeof(v_payload->'actionLabel') is distinct from 'string' or v_label is distinct from v_card.action_label then
          raise exception 'Card action changed. Refresh before recording again.' using errcode = '22023';
        end if;
        if jsonb_typeof(v_payload->'cardName') is distinct from 'string' or v_name is distinct from v_card.name then
          raise exception 'Card name changed. Refresh before recording again.' using errcode = '22023';
        end if;
        if v_card.kind <> 'laundry' then
          if v_expected is distinct from v_card.revision then
            raise exception 'Card changed before this report was shared. Refresh before recording again.' using errcode = '22023';
          end if;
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
        v_cycle := v_target.cycle_id; v_label := v_target.action_label; v_name := v_target.card_name;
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
      if (select count(*) from public.activities where household_id = v_house_id) >= 100000 then
        raise exception 'This household''s history is full. No further reports can be recorded.' using errcode = '22023';
      end if;
      update public.households set revision = revision + 1 where id = v_house_id returning revision into v_revision;
      insert into public.activities(operation_id,household_id,card_id,card_name,actor_id,actor_name,action,action_label,event_at,revision,cycle_id,target_id,status,reason)
        values(v_op_id,v_house_id,v_card_id,v_name,v_actor,v_actor_name,v_action,v_label,v_event_at,v_revision,v_cycle,v_target.id,v_status,v_reason);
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
  insert into private.operation_receipts(household_id,operation_id,actor_id,payload_hash,result) values(v_house_id,v_op_id,v_actor,v_hash,v_result);
  return v_result;
end $$;
