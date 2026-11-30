import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const connection = process.env.HOUSE_SIGNAL_TEST_DATABASE_URL;
if (!connection) throw new Error('Set HOUSE_SIGNAL_TEST_DATABASE_URL to a disposable local PostgreSQL database.');
const hostname = new URL(connection).hostname;
if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) throw new Error('Concurrency fixtures are restricted to loopback development databases.');
const psql = process.env.PSQL_PATH || 'psql';
const owner = randomUUID(), member = randomUUID(), third = randomUUID(), card = randomUUID();
let household;
function query(sql, barrier) {
  return new Promise((resolve, reject) => {
    const child = spawn(psql, ['-X', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '--dbname', connection], {
      windowsHide: true,
      env: { ...process.env, PGCONNECT_TIMEOUT: '5', PGOPTIONS: '-c statement_timeout=10000 -c lock_timeout=5000 -c idle_in_transaction_session_timeout=10000' },
    });
    let output = '', errors = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 20_000);
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('HOUSE_SIGNAL_BARRIER')) barrier?.();
    });
    child.stderr.on('data', chunk => { errors += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.stdin.on('error', error => { child.kill(); clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) reject(new Error('psql exceeded its 20-second deadline; connection terminated.'));
      else if (code === 0) resolve(output.trim());
      else reject(new Error(errors || `psql exited ${code}`));
    });
    child.stdin.end(sql);
  });
}
// Drain every connection before cleanup, even if one fails first.
async function parallel(promises) {
  const results = await Promise.allSettled(promises);
  const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length) throw new AggregateError(failures, 'Concurrent PostgreSQL queries failed.');
  return results.map(result => result.value);
}
const asActor = actor => `select set_config('request.jwt.claim.sub','${actor}',false);`;
const operation = (id, kind, payload) => ({ id, householdId: household, kind, payload });
const apply = op => `select public.hs_apply_operation('${JSON.stringify(op)}'::jsonb);`;
const jsonLines = output => output.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line));

const failures = [];
try {
  await query(`insert into auth.users(id,email) values ('${owner}','${owner}@house-signal.invalid'),('${member}','${member}@house-signal.invalid'),('${third}','${third}@house-signal.invalid');`);
  const result = await query(`${asActor(owner)} select public.hs_create_household('Concurrency fixture','Owner');`);
  household = result.split(/\r?\n/).at(-1);
  assert.match(household, /^[0-9a-f-]{36}$/);
  const invitation = jsonLines(await query(`${asActor(owner)} select public.hs_create_invite('${household}');`))[0];
  const joinResults = await parallel([member, third].map(actor => query(`${asActor(actor)} select public.hs_accept_invite('${invitation.token}','Second adult');`)));
  assert.equal(joinResults.filter(result => result.split(/\r?\n/).includes(household)).length, 1, 'exactly one concurrent invitation redemption succeeds');
  const second = joinResults[0].split(/\r?\n/).includes(household) ? member : third;
  const cardReceipt = jsonLines(await query(`${asActor(owner)} ${apply(operation(randomUUID(), 'card.upsert', { id: card, name: 'Activity', kind: 'event', preset: 'custom', actionLabel: 'Done', freshnessHours: null, expectedRevision: null }))}`))[0];
  assert.equal(cardReceipt.status, 'accepted');

  const report = () => operation(randomUUID(), 'report', { cardId: card, cardName: 'Activity', action: 'done', actionLabel: 'Done', eventAt: new Date().toISOString(), cycleId: null, expectedRevision: cardReceipt.revision });
  const firstReport = report(), secondReport = report();
  let signal;
  const ready = new Promise(resolve => { signal = resolve; });
  const firstWrite = query(`begin; ${asActor(owner)} ${apply(firstReport)} select 'HOUSE_SIGNAL_BARRIER'; select pg_sleep(1); commit;`, signal);
  await Promise.race([ready, firstWrite.then(() => { throw new Error('Expected barrier before first transaction completion.'); })]);
  const secondWrite = query(`${asActor(second)} ${apply(secondReport)}`);
  const pull = query(`${asActor(second)} select public.hs_snapshot('${household}');`);
  const concurrentResults = await parallel([firstWrite, secondWrite, pull]);
  const duringSnapshot = jsonLines(concurrentResults[2])[0];
  const afterSnapshot = jsonLines(await query(`${asActor(owner)} select public.hs_snapshot('${household}',${duringSnapshot.cursor});`))[0];
  assert.equal(afterSnapshot.activities.length, 2, 'both concurrent distinct reports survive');
  assert(afterSnapshot.activities.every(activity => activity.revision <= afterSnapshot.cursor));
  assert(duringSnapshot.activities.some(activity => activity.operationId === firstReport.id), 'snapshot cannot skip earlier uncommitted writer');
  assert(afterSnapshot.cursor >= duringSnapshot.cursor);

  const sameReport = report();
  const retries = await parallel([1, 2, 3].map(() => query(`${asActor(owner)} ${apply(sameReport)}`)));
  const receipts = retries.map(result => jsonLines(result)[0]);
  assert.deepEqual(receipts[0], receipts[1]);
  assert.deepEqual(receipts[1], receipts[2]);
  const final = jsonLines(await query(`${asActor(owner)} select public.hs_snapshot('${household}');`))[0];
  assert.equal(final.activities.length, 3, 'concurrent retries create exactly one additional activity');

  // A read in progress must not hold up the partner's read; only writes take the household row exclusively.
  let reading;
  const readStarted = new Promise(resolve => { reading = resolve; });
  const slowRead = query(`begin; ${asActor(owner)} select public.hs_snapshot('${household}'); select 'HOUSE_SIGNAL_BARRIER'; select pg_sleep(2); commit;`, reading);
  await Promise.race([readStarted, slowRead.then(() => { throw new Error('Expected barrier before the slow read completed.'); })]);
  const partnerRead = query(`${asActor(second)} select public.hs_snapshot('${household}',${final.cursor},true);`);
  const winner = await Promise.race([partnerRead.then(() => 'partner'), slowRead.then(() => 'slow')]);
  const [, partnerOutput] = await parallel([slowRead, partnerRead]);
  assert.equal(winner, 'partner', 'a partner read finishes while another read still holds its transaction open');
  assert.deepEqual(Object.keys(jsonLines(partnerOutput)[0]).sort(), ['cursor', 'serverTime', 'unchanged']);
} catch (error) {
  failures.push(error);
} finally {
  try {
    // Use fixture identity, even if creation committed but its response was lost.
    // No shared fixtures or pre-existing user/household rows can match these UUIDs.
    await query(`begin; delete from public.households where owner_id = '${owner}'; delete from auth.users where id in ('${owner}','${member}','${third}'); commit;`);
  } catch (error) {
    failures.push(new Error(`Fixture cleanup failed for synthetic owner ${owner}.`, { cause: error }));
  }
}
if (failures.length) throw new AggregateError(failures, 'HouseSignal concurrency verification failed.');
console.log('Concurrent invitation redemption, commit-safe cursor, distinct writers, retry identity, non-blocking reads and fixture cleanup passed.');
