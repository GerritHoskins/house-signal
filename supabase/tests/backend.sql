-- Run against a disposable local Supabase database with psql -v ON_ERROR_STOP=1.
-- Every fixture and mutation is rolled back. This is intentionally behavioral:
-- authorization, retry identity, conflict preservation and deletion are exercised.
begin;
create function pg_temp.assert_true(value boolean, message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'ASSERTION FAILED: %', message; end if; end $$;
create function pg_temp.expect_denied(statement text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when insufficient_privilege then return;
  end;
  raise exception 'Expected access denial: %', statement;
end $$;
create function pg_temp.expect_invalid(statement text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when invalid_parameter_value then return;
  end;
  raise exception 'Expected input rejection: %', statement;
end $$;

insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000001','owner@house-signal.invalid'),
 ('10000000-0000-4000-8000-000000000002','member@house-signal.invalid'),
 ('10000000-0000-4000-8000-000000000003','outsider@house-signal.invalid');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select set_config('test.house', public.hs_create_household('Test home','Owner')::text,true);
select set_config('test.invite',public.hs_create_invite(current_setting('test.house')::uuid)::text,true);
select pg_temp.assert_true((select count(*) = 1 from private.invitations), 'invitation is stored');
select pg_temp.assert_true((select octet_length(token_hash) = 32 from private.invitations limit 1), 'invitation stores hash only');

-- Anonymous users cannot call RPCs; outsiders cannot read tables or guess IDs.
set local role anon;
select pg_temp.expect_denied('select public.hs_snapshot(''' || current_setting('test.house') || ''')');
reset role;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
set local role authenticated;
select pg_temp.assert_true((select count(*) = 0 from public.households), 'RLS hides other households');
select pg_temp.assert_true((select count(*) = 0 from public.household_members), 'RLS hides other members');
select pg_temp.expect_denied('select public.hs_snapshot(''' || current_setting('test.house') || ''')');
select pg_temp.expect_denied('select public.hs_prepare_account_deletion(''10000000-0000-4000-8000-000000000001'')');
select pg_temp.expect_denied('select * from private.invitations');
select pg_temp.expect_denied('insert into public.households(name,owner_id) values (''bypass'',''10000000-0000-4000-8000-000000000003'')');
reset role;

-- Valid one-time invite, member limit, expiry, revocation and throttling.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true(public.hs_accept_invite(current_setting('test.invite')::jsonb->>'token','Member') = current_setting('test.house')::uuid, 'second adult can join');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select pg_temp.assert_true(public.hs_accept_invite(current_setting('test.invite')::jsonb->>'token','Third') is null, 'consumed invite cannot be reused');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_invalid('select public.hs_create_invite(''' || current_setting('test.house') || ''')');
select pg_temp.assert_true(jsonb_array_length(public.hs_snapshot(current_setting('test.house')::uuid)->'members') = 2, 'snapshot includes two adults');

-- Immutable receipt and explicit, distinct reports.
select set_config('test.cardop',jsonb_build_object('id','20000000-0000-4000-8000-000000000001','householdId',current_setting('test.house'),
 'kind','card.upsert','payload',jsonb_build_object('id','30000000-0000-4000-8000-000000000001','name','Plants','kind','last_done','preset','plants','actionLabel','Watered','freshnessHours',72,'expectedRevision',null))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.cardop')::jsonb)->>'status' = 'accepted','create card');
select set_config('test.report',jsonb_build_object('id','20000000-0000-4000-8000-000000000002','householdId',current_setting('test.house'),
 'kind','report','payload',jsonb_build_object('cardId','30000000-0000-4000-8000-000000000001','cardName','Plants','action','done','actionLabel','Watered','eventAt','2026-11-07T09:00:00Z','cycleId',null,
 'expectedRevision',(select revision from public.cards where id = '30000000-0000-4000-8000-000000000001')))::text,true);
select set_config('test.receipt',public.hs_apply_operation(current_setting('test.report')::jsonb)::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.report')::jsonb) = current_setting('test.receipt')::jsonb,'retry returns existing receipt');
select pg_temp.assert_true((select count(*) = 1 from public.activities),'retry does not duplicate');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(current_setting('test.report')::jsonb,'{payload,eventAt}','"2026-11-07T10:00:00Z"'))->>'status' = 'rejected','changed payload rejected');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(current_setting('test.report')::jsonb,'{id}','"20000000-0000-4000-8000-000000000003"'))->>'status' = 'accepted','distinct report preserved');
select pg_temp.assert_true((select count(*) = 2 from public.activities),'distinct reports remain separate');
select pg_temp.assert_true((select bool_and(actor_id = '10000000-0000-4000-8000-000000000001') from public.activities),'actor derived from auth');
select pg_temp.expect_invalid('select public.hs_apply_operation(''' || (current_setting('test.report')::jsonb || '{"actorId":"spoof"}'::jsonb)::text || '''::jsonb)');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(current_setting('test.report')::jsonb,'{id}','"20000000-0000-4000-8000-000000000013"'),'{payload,eventAt}','"not-a-date"'))->>'status' = 'rejected','malformed timestamp is a durable rejection');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(current_setting('test.cardop')::jsonb,'{id}','"20000000-0000-4000-8000-000000000014"'),'{payload,preset}','"pet"'))->>'status' = 'rejected','excluded or unsupported presets rejected');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(current_setting('test.cardop')::jsonb,'{id}','"20000000-0000-4000-8000-000000000015"'),'{payload,freshnessHours}','0'))->>'status' = 'rejected','freshness interval validated by server');

-- Correction retains the target and attributes the corrective record.
select set_config('test.target',(select id::text from public.activities where operation_id = '20000000-0000-4000-8000-000000000002'),true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.report')::jsonb)->>'status' = 'rejected','another actor cannot claim an existing receipt');
select set_config('test.correct',jsonb_build_object('id','20000000-0000-4000-8000-000000000004','householdId',current_setting('test.house'),
 'kind','correct','payload',jsonb_build_object('cardId','30000000-0000-4000-8000-000000000001','targetId',current_setting('test.target'),'eventAt','2026-11-07T10:01:00Z','expectedRevision',null))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.correct')::jsonb)->>'status' = 'accepted','member can correct shared report');
select pg_temp.assert_true((select count(*) = 3 from public.activities),'correction retains original');
select pg_temp.assert_true((select actor_id = '10000000-0000-4000-8000-000000000002' from public.activities where action = 'corrected'),'correction attribution');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(current_setting('test.correct')::jsonb,'{id}','"20000000-0000-4000-8000-000000000005"'))->>'status' = 'rejected','double correction rejected');

-- Laundry stale attempts persist as conflicts without advancing lifecycle.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.assert_true(public.hs_apply_operation(jsonb_build_object('id','20000000-0000-4000-8000-000000000006','householdId',current_setting('test.house'),
 'kind','card.upsert','payload',jsonb_build_object('id','30000000-0000-4000-8000-000000000002','name','Laundry','kind','laundry','preset','laundry','actionLabel','Report','freshnessHours',null,'expectedRevision',null)))->>'status' = 'accepted','create laundry');
select set_config('test.start',jsonb_build_object('id','20000000-0000-4000-8000-000000000007','householdId',current_setting('test.house'),'kind','report','payload',jsonb_build_object(
 'cardId','30000000-0000-4000-8000-000000000002','cardName','Laundry','action','started','actionLabel','Report','eventAt','2026-11-07T10:03:00Z','cycleId','40000000-0000-4000-8000-000000000001',
 'expectedRevision',(select revision from public.cards where id = '30000000-0000-4000-8000-000000000002')))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.start')::jsonb)->>'status' = 'accepted','start laundry');
select set_config('test.conflict',jsonb_set(current_setting('test.start')::jsonb,'{id}','"20000000-0000-4000-8000-000000000008"')::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.conflict')::jsonb)->>'status' = 'conflict','stale lifecycle preserved as conflict');
select pg_temp.assert_true((select phase = 'started' from public.cards where id = '30000000-0000-4000-8000-000000000002'),'conflict cannot change laundry');
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.conflict')::jsonb)->>'status' = 'conflict','conflict retry stable');
select set_config('test.finish',jsonb_build_object('id','20000000-0000-4000-8000-000000000009','householdId',current_setting('test.house'),'kind','report','payload',jsonb_build_object(
 'cardId','30000000-0000-4000-8000-000000000002','cardName','Laundry','action','finished','actionLabel','Report','eventAt','2026-11-07T10:04:00Z','cycleId','40000000-0000-4000-8000-000000000001',
 'expectedRevision',(select revision from public.cards where id = '30000000-0000-4000-8000-000000000002')))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.finish')::jsonb)->>'status' = 'accepted','finish laundry');
select set_config('test.undo_start',jsonb_build_object('id','20000000-0000-4000-8000-000000000010','householdId',current_setting('test.house'),'kind','correct','payload',jsonb_build_object(
 'cardId','30000000-0000-4000-8000-000000000002','targetId',(select id from public.activities where operation_id = '20000000-0000-4000-8000-000000000007'),
 'eventAt','2026-11-07T10:05:00Z','expectedRevision',(select revision from public.cards where id = '30000000-0000-4000-8000-000000000002')))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.undo_start')::jsonb)->>'status' = 'rejected','cannot undo underneath later laundry transition');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(current_setting('test.undo_start')::jsonb,'{id}','"20000000-0000-4000-8000-000000000011"'),'{payload,targetId}',
 to_jsonb((select id::text from public.activities where operation_id = '20000000-0000-4000-8000-000000000009'))))->>'status' = 'accepted','undo latest laundry transition');
select pg_temp.assert_true((select phase = 'started' from public.cards where id = '30000000-0000-4000-8000-000000000002'),'undo recomputes lifecycle');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_build_object('id','20000000-0000-4000-8000-000000000012','householdId',current_setting('test.house'),'kind','resolve','payload',jsonb_build_object(
 'cardId','30000000-0000-4000-8000-000000000002','targetId',(select id from public.activities where operation_id = '20000000-0000-4000-8000-000000000008'),
 'eventAt','2026-11-07T10:06:00Z','expectedRevision',null)))->>'status' = 'accepted','explicit dismissal preserves conflicting attempt');
select pg_temp.assert_true((select count(*) = 1 from public.activities where status = 'conflict'),'conflict retained after dismissal');

-- Export/cursor fallback and negative write isolation.
select pg_temp.assert_true(public.hs_export(current_setting('test.house')::uuid)->'activities' = public.hs_snapshot(current_setting('test.house')::uuid,999999)->'activities','stale/future cursors get authoritative snapshot');
select pg_temp.assert_true(not (public.hs_export(current_setting('test.house')::uuid) ?| array['invitations','receipts','token']),'export excludes secrets');
set local role authenticated;
select pg_temp.expect_denied('delete from public.activities');
select pg_temp.expect_denied('update public.households set revision = 0');
reset role;

-- Re-run outsider checks after real cards and history exist; empty tables must
-- not make authorization checks pass accidentally.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
set local role authenticated;
select pg_temp.assert_true((select count(*) = 0 from public.cards),'RLS hides populated cards from outsider');
select pg_temp.assert_true((select count(*) = 0 from public.activities),'RLS hides populated history from outsider');
select pg_temp.expect_denied('select public.hs_apply_operation(''' || current_setting('test.report') || '''::jsonb)');
select pg_temp.expect_denied('select public.hs_export(''' || current_setting('test.house') || ''')');
reset role;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
set local role authenticated;
select pg_temp.expect_denied('select public.hs_create_invite(''' || current_setting('test.house') || ''')');
select pg_temp.expect_denied('select public.hs_revoke_invites(''' || current_setting('test.house') || ''')');
select pg_temp.expect_invalid('select public.hs_remove_member(''' || current_setting('test.house') || ''',''10000000-0000-4000-8000-000000000001'')');
select pg_temp.expect_denied('select public.hs_delete_household(''' || current_setting('test.house') || ''')');
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.report')::jsonb)->>'status' = 'rejected','authenticated member cannot replay owner receipt');
reset role;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);

-- Removal invalidates old receipts and offline work before any retry is accepted.
select public.hs_remove_member(current_setting('test.house')::uuid,'10000000-0000-4000-8000-000000000002');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.expect_denied('select public.hs_apply_operation(''' || current_setting('test.correct') || '''::jsonb)');
select pg_temp.expect_denied('select public.hs_snapshot(''' || current_setting('test.house') || ''')');
set local role authenticated;
select pg_temp.assert_true((select count(*) = 0 from public.households),'removed member cannot receive authorized realtime row');
reset role;

-- Expiry/revocation and failed-attempt throttle must survive successful RPC return.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select set_config('test.expired',public.hs_create_invite(current_setting('test.house')::uuid)::text,true);
update private.invitations set expires_at = clock_timestamp() - interval '1 second' where id = (current_setting('test.expired')::jsonb->>'id')::uuid;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true(public.hs_accept_invite(current_setting('test.expired')::jsonb->>'token','Member') is null,'expired invite denied');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select set_config('test.revoked',public.hs_create_invite(current_setting('test.house')::uuid)::text,true);
select public.hs_revoke_invites(current_setting('test.house')::uuid);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.assert_true(public.hs_accept_invite(current_setting('test.revoked')::jsonb->>'token','Member') is null,'revoked invite denied');
select public.hs_accept_invite('invalid','Member') from generate_series(1,11);
select pg_temp.assert_true((select attempts >= 10 from private.invite_attempts where user_id = '10000000-0000-4000-8000-000000000002'),'invalid attempts persist throttle');

-- Account erasure keeps history, removes attribution, and blocks JWT replay.
select public.hs_prepare_account_deletion('10000000-0000-4000-8000-000000000002');
select pg_temp.assert_true((select actor_id is null and actor_name = 'Deleted member' from public.activities where action='corrected' and card_id='30000000-0000-4000-8000-000000000001'),'account cleanup anonymizes prior history');
select pg_temp.assert_true((select count(*) = 1 from private.operation_receipts where operation_id = '20000000-0000-4000-8000-000000000004' and actor_id is null),'idempotency survives account deletion');
select pg_temp.expect_denied('select public.hs_current_household()');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select pg_temp.expect_invalid('select public.hs_prepare_account_deletion(''10000000-0000-4000-8000-000000000001'')');
select pg_temp.expect_invalid('select public.hs_remove_member(''' || current_setting('test.house') || ''',''10000000-0000-4000-8000-000000000001'')');
select public.hs_delete_household(current_setting('test.house')::uuid);
select pg_temp.assert_true((select count(*) = 0 from public.activities),'household deletion removes history');
select pg_temp.assert_true((select count(*) = 0 from private.operation_receipts),'household deletion removes receipts');
select pg_temp.expect_denied('select public.hs_apply_operation(''' || current_setting('test.report') || '''::jsonb)');
select pg_temp.expect_denied('select public.hs_snapshot(''' || current_setting('test.house') || ''')');

-- Card edits must not rewrite what earlier reports meant. A queued report
-- captured under the old configuration gets a durable, visible rejection.
select set_config('test.labels_house',public.hs_create_household('History fixture','Owner')::text,true);
select set_config('test.labels_card',jsonb_build_object('id','20000000-0000-4000-8000-000000000021','householdId',current_setting('test.labels_house'),
 'kind','card.upsert','payload',jsonb_build_object('id','30000000-0000-4000-8000-000000000021','name','Kitchen plants','kind','event','preset','custom','actionLabel','Watered','freshnessHours',null,'expectedRevision',null))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.labels_card')::jsonb)->>'status' = 'accepted','create editable event card');
select set_config('test.original_report',jsonb_build_object('id','20000000-0000-4000-8000-000000000022','householdId',current_setting('test.labels_house'),
 'kind','report','payload',jsonb_build_object('cardId','30000000-0000-4000-8000-000000000021','cardName','Kitchen plants','action','done','actionLabel','Watered',
 'eventAt','2026-11-07T11:00:00Z','cycleId',null,'expectedRevision',(select revision from public.cards where id='30000000-0000-4000-8000-000000000021')))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.original_report')::jsonb)->>'status' = 'accepted','original configuration report accepted');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(current_setting('test.original_report')::jsonb,'{id}','"20000000-0000-4000-8000-000000000023"'))->>'status' = 'accepted','distinct event reports sharing configuration revision remain accepted');
select pg_temp.assert_true((select count(*)=2 from public.activities where household_id=current_setting('test.labels_house')::uuid),'distinct event reports are preserved before editing');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(jsonb_set(jsonb_set(current_setting('test.labels_card')::jsonb,
 '{id}','"20000000-0000-4000-8000-000000000024"'),'{payload,name}','"Balcony plants"'),'{payload,actionLabel}','"Pruned"'),
 '{payload,expectedRevision}',to_jsonb((select revision from public.cards where id='30000000-0000-4000-8000-000000000021'))))->>'status' = 'accepted','card name and action can be edited');
select pg_temp.assert_true((select bool_and(card_name='Kitchen plants' and action_label='Watered') from public.activities where household_id=current_setting('test.labels_house')::uuid),'editing preserves immutable activity name and action');
select set_config('test.stale_report',jsonb_set(current_setting('test.original_report')::jsonb,'{id}','"20000000-0000-4000-8000-000000000025"')::text,true);
select set_config('test.stale_receipt',public.hs_apply_operation(current_setting('test.stale_report')::jsonb)::text,true);
select pg_temp.assert_true(current_setting('test.stale_receipt')::jsonb->>'status' = 'rejected','offline report with stale metadata is rejected');
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.stale_report')::jsonb)=current_setting('test.stale_receipt')::jsonb,'stale report rejection remains idempotent');
select pg_temp.assert_true((select count(*)=2 from public.activities where household_id=current_setting('test.labels_house')::uuid),'stale metadata does not fabricate a differently labelled activity');
select set_config('test.new_report',jsonb_set(jsonb_set(jsonb_set(jsonb_set(current_setting('test.original_report')::jsonb,
 '{id}','"20000000-0000-4000-8000-000000000026"'),'{payload,cardName}','"Balcony plants"'),'{payload,actionLabel}','"Pruned"'),
 '{payload,expectedRevision}',to_jsonb((select revision from public.cards where id='30000000-0000-4000-8000-000000000021')))::text,true);
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(current_setting('test.new_report')::jsonb,'{id}','"20000000-0000-4000-8000-000000000027"'),
 '{payload,expectedRevision}',current_setting('test.original_report')::jsonb#>'{payload,expectedRevision}'))->>'status'='rejected','current labels cannot bypass a stale configuration revision');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(current_setting('test.new_report')::jsonb,'{id}','"20000000-0000-4000-8000-000000000028"'),
 '{payload,actionLabel}','"Watered"'))->>'status'='rejected','current revision cannot bypass a stale action label');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(current_setting('test.new_report')::jsonb,'{id}','"20000000-0000-4000-8000-000000000029"'),
 '{payload,cardName}','"Kitchen plants"'))->>'status'='rejected','current revision cannot bypass a stale card name');
select pg_temp.assert_true(public.hs_apply_operation(current_setting('test.new_report')::jsonb)->>'status'='accepted','new explicit report captures edited metadata');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_build_object('id','20000000-0000-4000-8000-000000000030','householdId',current_setting('test.labels_house'),
 'kind','correct','payload',jsonb_build_object('cardId','30000000-0000-4000-8000-000000000021','targetId',(select id from public.activities where operation_id='20000000-0000-4000-8000-000000000022'),
 'eventAt','2026-11-07T11:01:00Z','expectedRevision',null)))->>'status'='accepted','old report can be corrected after card edit');
select pg_temp.assert_true((select card_name='Kitchen plants' and action_label='Watered' from public.activities where operation_id='20000000-0000-4000-8000-000000000030'),'correction snapshots target metadata, not current card');
select pg_temp.assert_true((select bool_and(item ? 'cardName' and item ? 'actionLabel') from jsonb_array_elements(public.hs_export(current_setting('test.labels_house')::uuid)->'activities') item),'export includes immutable report metadata');

-- Use fresh actors so both rate-limit boundaries are independent of earlier
-- invitation attempts. A still-valid token is the throttle oracle: malformed
-- tokens alone would be rejected even if rate limiting were accidentally removed.
insert into auth.users(id,email) values
 ('10000000-0000-4000-8000-000000000004','throttle-owner@house-signal.invalid'),
 ('10000000-0000-4000-8000-000000000005','throttle-member@house-signal.invalid');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
set local role authenticated;
select set_config('test.throttle_house',public.hs_create_household('Invitation throttle fixture','Owner')::text,true);
select public.hs_create_invite(current_setting('test.throttle_house')::uuid) from generate_series(1,4);
select set_config('test.throttle_invite',public.hs_create_invite(current_setting('test.throttle_house')::uuid)::text,true);
select pg_temp.expect_invalid('select public.hs_create_invite(''' || current_setting('test.throttle_house') || ''')');
reset role;
select pg_temp.assert_true((select count(*) = 5 from private.invitations where household_id=current_setting('test.throttle_house')::uuid),
 'sixth invitation is rejected without inserting another token');
select pg_temp.assert_true((select count(*) = 1 and bool_and(id=(current_setting('test.throttle_invite')::jsonb->>'id')::uuid)
 from private.invitations where household_id=current_setting('test.throttle_house')::uuid
 and revoked_at is null and consumed_at is null and expires_at > clock_timestamp()),
 'creation throttling preserves the fifth outstanding valid invitation');

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000005',true);
set local role authenticated;
select pg_temp.assert_true(bool_and(public.hs_accept_invite('invalid','Member') is null),'ten malformed invitation attempts are denied') from generate_series(1,10);
reset role;
select pg_temp.assert_true((select attempts = 10 from private.invite_attempts where user_id='10000000-0000-4000-8000-000000000005'),
 'acceptance throttle records the exact ten-attempt boundary');
set local role authenticated;
select pg_temp.assert_true(public.hs_accept_invite(current_setting('test.throttle_invite')::jsonb->>'token','Member') is null,
 'the eleventh acceptance attempt rejects an otherwise valid invitation');
reset role;
select pg_temp.assert_true((select attempts = 11 from private.invite_attempts where user_id='10000000-0000-4000-8000-000000000005'),
 'throttled valid-token attempt remains counted');
select pg_temp.assert_true(not exists(select 1 from public.household_members where user_id='10000000-0000-4000-8000-000000000005')
 and (select consumed_at is null and revoked_at is null from private.invitations where id=(current_setting('test.throttle_invite')::jsonb->>'id')::uuid),
 'throttling neither joins the member nor consumes or revokes the valid invitation');

-- Move only the disposable actor's attempt window, then prove the same token
-- really is valid and usable once the throttle window has elapsed.
update private.invite_attempts set window_start=clock_timestamp()-interval '61 minutes'
 where user_id='10000000-0000-4000-8000-000000000005';
set local role authenticated;
select pg_temp.assert_true(public.hs_accept_invite(current_setting('test.throttle_invite')::jsonb->>'token','Member')=current_setting('test.throttle_house')::uuid,
 'same invitation succeeds after the acceptance throttle window expires');
reset role;
select pg_temp.assert_true((select attempts = 1 from private.invite_attempts where user_id='10000000-0000-4000-8000-000000000005'),
 'expired acceptance window restarts its counter');
-- Write limits: bounded request size, hashed receipts, card and history caps, per-actor throttle.
insert into auth.users(id,email) values ('10000000-0000-4000-8000-000000000006','limits@house-signal.invalid');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000006',true);
select set_config('test.limit_house', public.hs_create_household('Limits home','Limiter')::text,true);
create function pg_temp.limit_card(n integer, name text default null, expected bigint default null) returns jsonb language sql as $$
  select jsonb_build_object('id',('60000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,'householdId',current_setting('test.limit_house'),
    'kind','card.upsert','payload',jsonb_build_object('id',('61000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
      'name',coalesce(name,'Card ' || n),'kind','event','preset','custom','actionLabel','Done','freshnessHours',null,'expectedRevision',expected)) $$;

select pg_temp.assert_true(not exists(select 1 from information_schema.columns where table_schema='private'
  and table_name='operation_receipts' and column_name='payload'),'receipts no longer keep operation payloads');
select pg_temp.expect_invalid('select public.hs_apply_operation(pg_temp.limit_card(900, repeat(''x'',5000)))');
select pg_temp.assert_true((select count(*) = 0 from private.operation_receipts where household_id=current_setting('test.limit_house')::uuid),
  'an oversized operation is refused without storing anything');

select pg_temp.assert_true(public.hs_apply_operation(pg_temp.limit_card(1))->>'status' = 'accepted','first card within limits is accepted');
select pg_temp.assert_true((select octet_length(payload_hash) = 32 from private.operation_receipts
  where operation_id='60000000-0000-4000-8000-000000000001'),'receipt stores a fixed-size hash of the request');
select pg_temp.assert_true(public.hs_apply_operation(pg_temp.limit_card(1))->>'status' = 'accepted','hashed receipt still makes a retry idempotent');
select pg_temp.assert_true((select count(*) = 1 from public.cards where household_id=current_setting('test.limit_house')::uuid),'retry does not create a second card');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(pg_temp.limit_card(1),'{payload,name}','"Other"'))->>'reason' like 'Operation ID was already used%',
  'hashed receipt still rejects a reused ID with a different request');

select pg_temp.assert_true(bool_and(public.hs_apply_operation(pg_temp.limit_card(n))->>'status' = 'accepted'),'cards up to the household limit are accepted')
  from generate_series(2,50) n;
select set_config('test.over_limit', public.hs_apply_operation(pg_temp.limit_card(51))::text, true);
select pg_temp.assert_true(current_setting('test.over_limit')::jsonb->>'status' = 'rejected'
  and current_setting('test.over_limit')::jsonb->>'reason' like '%50 cards%','the card beyond the limit is durably rejected with a clear reason');
select pg_temp.assert_true((select count(*) = 50 from public.cards where household_id=current_setting('test.limit_house')::uuid),'card limit holds');
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(pg_temp.limit_card(1,'Renamed',
  (select revision from public.cards where id='61000000-0000-4000-8000-000000000001')),'{id}','"60000000-0000-4000-8000-000000000777"'),'{payload,id}','"61000000-0000-4000-8000-000000000001"'))->>'status' = 'accepted',
  'an existing card can still be edited at the limit');

-- A card ID that exists in another household is unavailable and never overwritten.
insert into auth.users(id,email) values ('10000000-0000-4000-8000-000000000007','neighbour@house-signal.invalid');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000007',true);
select set_config('test.neighbour_house', public.hs_create_household('Neighbour home','Neighbour')::text,true);
select pg_temp.assert_true(public.hs_apply_operation(jsonb_build_object('id','62000000-0000-4000-8000-000000000001','householdId',current_setting('test.neighbour_house'),
  'kind','card.upsert','payload',jsonb_build_object('id','63000000-0000-4000-8000-000000000001','name','Neighbour card','kind','event','preset','custom',
  'actionLabel','Done','freshnessHours',null,'expectedRevision',null)))->>'status' = 'accepted','a second household owns a card');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000006',true);
select pg_temp.assert_true(public.hs_apply_operation(jsonb_set(jsonb_set(pg_temp.limit_card(52),'{payload,id}','"63000000-0000-4000-8000-000000000001"'),'{payload,name}','"Hijack"'))->>'reason' = 'Card is unavailable.',
  'another household''s card ID is unavailable');
select pg_temp.assert_true((select name = 'Neighbour card' and household_id = current_setting('test.neighbour_house')::uuid from public.cards
  where id='63000000-0000-4000-8000-000000000001'),'another household''s card is not overwritten');

-- History cap, proven with directly inserted fixture rows.
insert into public.activities(operation_id,household_id,card_id,card_name,actor_id,actor_name,action,action_label,event_at,revision,status)
  select gen_random_uuid(),current_setting('test.limit_house')::uuid,'61000000-0000-4000-8000-000000000002','Card 2',
    '10000000-0000-4000-8000-000000000006','Limiter','done','Done',clock_timestamp(),1000000+g,'accepted' from generate_series(1,100000) g;
select set_config('test.history_full', public.hs_apply_operation(jsonb_build_object('id','60000000-0000-4000-8000-000000000800',
  'householdId',current_setting('test.limit_house'),'kind','report','payload',jsonb_build_object('cardId','61000000-0000-4000-8000-000000000002',
  'cardName','Card 2','action','done','actionLabel','Done','eventAt','2026-11-07T09:00:00Z','cycleId',null,
  'expectedRevision',(select revision from public.cards where id='61000000-0000-4000-8000-000000000002'))))::text,true);
select pg_temp.assert_true(current_setting('test.history_full')::jsonb->>'status' = 'rejected'
  and current_setting('test.history_full')::jsonb->>'reason' like '%history is full%','a report beyond the history limit is rejected with a clear reason');

-- Per-actor throttle: refused at the hourly limit without recording, and released when the window passes.
select pg_temp.assert_true((select operations between 1 and 1000 from private.operation_windows where user_id='10000000-0000-4000-8000-000000000006'),
  'operations are counted per actor');
update private.operation_windows set operations = 1000 where user_id='10000000-0000-4000-8000-000000000006';
select pg_temp.expect_invalid('select public.hs_apply_operation(pg_temp.limit_card(1))');
select pg_temp.assert_true((select operations = 1000 from private.operation_windows where user_id='10000000-0000-4000-8000-000000000006'),
  'a throttled call stays at the limit');
update private.operation_windows set window_start = clock_timestamp() - interval '61 minutes' where user_id='10000000-0000-4000-8000-000000000006';
select pg_temp.assert_true(public.hs_apply_operation(pg_temp.limit_card(1))->>'status' = 'accepted','the throttle releases after its window');
select pg_temp.assert_true((select operations = 1 from private.operation_windows where user_id='10000000-0000-4000-8000-000000000006'),
  'an expired window restarts its counter');
set local role authenticated;
select pg_temp.expect_denied('select * from private.operation_windows');
reset role;
-- Deletion markers: dated, refreshed by a retry, and forgotten after 24 hours.
insert into auth.users(id,email) values ('10000000-0000-4000-8000-000000000008','leaver@house-signal.invalid');
select public.hs_prepare_account_deletion('10000000-0000-4000-8000-000000000008');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000008',true);
select pg_temp.expect_denied('select public.hs_current_household()');
update private.deleting_accounts set created_at = now() - interval '23 hours';
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000006',true);
select public.hs_current_household();
select pg_temp.assert_true((select count(*) = 1 from private.deleting_accounts where user_id = '10000000-0000-4000-8000-000000000008'),'a marker younger than 24 hours is kept');
select public.hs_prepare_account_deletion('10000000-0000-4000-8000-000000000008');
select pg_temp.assert_true((select created_at > now() - interval '1 minute' from private.deleting_accounts where user_id = '10000000-0000-4000-8000-000000000008'),'a deletion retry renews its marker');
update private.deleting_accounts set created_at = now() - interval '25 hours';
select public.hs_current_household();
select pg_temp.assert_true((select count(*) = 0 from private.deleting_accounts),'markers older than 24 hours are forgotten');
-- Snapshot: a caller that opts in gets a small "unchanged" answer at the current cursor; everyone else gets the full snapshot.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000006',true);
select set_config('test.limit_rev', public.hs_snapshot(current_setting('test.limit_house')::uuid)->>'cursor', true);
select pg_temp.assert_true((select r->'unchanged' = 'true'::jsonb and (r->>'cursor')::bigint = current_setting('test.limit_rev')::bigint
  and r ? 'serverTime' and not r ?| array['household','members','cards','activities']
  from (select public.hs_snapshot(current_setting('test.limit_house')::uuid, current_setting('test.limit_rev')::bigint, true) r) q),
  'the current cursor returns no cards or activities when the caller opts in');
select pg_temp.assert_true((select r ?& array['household','members','cards','activities'] and not r ? 'unchanged'
  from (select public.hs_snapshot(current_setting('test.limit_house')::uuid, current_setting('test.limit_rev')::bigint) r) q),
  'a caller that does not opt in still gets a full snapshot at the current cursor');
select pg_temp.assert_true((select bool_and(r ?& array['household','members','cards','activities'] and jsonb_array_length(r->'cards') > 0
  and (r->>'cursor')::bigint = current_setting('test.limit_rev')::bigint)
  from (select public.hs_snapshot(current_setting('test.limit_house')::uuid, c, true) r
    from unnest(array[0, current_setting('test.limit_rev')::bigint - 1, 999999]) c) q),
  'older and unknown cursors return a full snapshot');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000007',true);
select pg_temp.expect_denied('select public.hs_snapshot(''' || current_setting('test.limit_house') || ''',' || current_setting('test.limit_rev') || ',true)');
select pg_temp.assert_true(has_function_privilege('authenticated','public.hs_snapshot(uuid,bigint,boolean)','execute')
  and not has_function_privilege('anon','public.hs_snapshot(uuid,bigint,boolean)','execute')
  and to_regprocedure('public.hs_snapshot(uuid,bigint)') is null,'only signed-in callers can read snapshots, through one function');
rollback;
select 'HouseSignal backend assertions passed' as result;
