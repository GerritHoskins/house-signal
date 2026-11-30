-- Snapshot reads: an opted-in caller whose cursor equals the household revision gets a small
-- "unchanged" answer instead of the full history, and reads take a shared row lock so they no
-- longer queue behind each other. Installed apps already send their cursor and expect a full
-- snapshot, so the short answer is returned only when p_unchanged_ok is true.
drop function public.hs_snapshot(uuid, bigint);

create function public.hs_snapshot(p_household_id uuid, p_cursor bigint default 0, p_unchanged_ok boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_actor(); v_house public.households; v_cards jsonb; v_members jsonb; v_activities jsonb;
begin
  -- A shared lock: this read waits for a write in progress, so its cursor never skips one,
  -- but two reads never wait for each other.
  select * into v_house from public.households where id = p_household_id for share;
  if not found or not exists (select 1 from public.household_members
    where household_id = p_household_id and user_id = v_actor) then
    raise exception 'Household access has ended.' using errcode = '42501';
  end if;
  if p_unchanged_ok and p_cursor = v_house.revision then
    return jsonb_build_object('unchanged',true,'cursor',v_house.revision,'serverTime',clock_timestamp());
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',user_id,'displayName',display_name,'role',role) order by joined_at, user_id),'[]')
    into v_members from public.household_members where household_id = p_household_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'householdId',household_id,'name',name,'kind',kind,'preset',preset,
      'actionLabel',action_label,'freshnessHours',freshness_hours,'revision',revision,'cycleId',cycle_id,'phase',phase) order by name,id),'[]')
    into v_cards from public.cards where household_id = p_household_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'operationId',operation_id,'householdId',household_id,'cardId',card_id,'cardName',card_name,
      'actorId',actor_id,'actorName',actor_name,'action',action,'actionLabel',action_label,'source',source,'eventAt',event_at,'acceptedAt',accepted_at,
      'revision',revision,'cycleId',cycle_id,'targetId',target_id,'status',status,'reason',reason) order by revision),'[]')
    into v_activities from public.activities where household_id = p_household_id;
  return jsonb_build_object('household',jsonb_build_object('id',v_house.id,'name',v_house.name,'ownerId',v_house.owner_id,'revision',v_house.revision),
    'members',v_members,'cards',v_cards,'activities',v_activities,'cursor',v_house.revision,'serverTime',clock_timestamp());
end $$;

revoke execute on function public.hs_snapshot(uuid, bigint, boolean) from public, anon;
grant execute on function public.hs_snapshot(uuid, bigint, boolean) to authenticated;
notify pgrst, 'reload schema';
