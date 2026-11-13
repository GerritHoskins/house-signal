import assert from 'node:assert/strict';
import test from 'node:test';
import type { OutboxEntry } from '../src/domain/types';
import { householdSwitchMessage, localLossMessage, prepareSetup, remoteActionReason } from '../src/ui/accessState';

const values = { mode: 'create' as const, name: '  Robin  ', householdName: '  Window House  ', token: '  INVITE  ' };
const entry = (status: OutboxEntry['status']): OutboxEntry => ({
  status, createdAt: '2026-11-07T10:00:00Z', error: status === 'rejected' ? 'Membership ended' : null,
  operation: { id: status, householdId: 'previous', kind: 'correct', payload: { cardId: 'card', targetId: 'original', eventAt: '2026-11-07T10:00:00Z', expectedRevision: null } },
});

test('setup validates display and household names before proposing a household switch', () => {
  assert.equal(prepareSetup({ ...values, name: ' ' }, [entry('rejected')]).error?.field, 'name');
  assert.equal(prepareSetup({ ...values, name: 'n'.repeat(61) }, []).error?.field, 'name');
  assert.equal(prepareSetup({ ...values, householdName: 'h'.repeat(81) }, []).error?.field, 'householdName');
  const valid = prepareSetup({ ...values, name: 'n'.repeat(60), householdName: 'h'.repeat(80) }, []);
  assert.equal(valid.request?.name.length, 60);
  assert.equal(valid.request?.householdName.length, 80);
});

test('joining requires the invitation rather than the hidden create-household field', () => {
  assert.equal(prepareSetup({ ...values, mode: 'join', householdName: '', token: ' ' }, []).error?.field, 'token');
  const valid = prepareSetup({ ...values, mode: 'join', householdName: '', token: ' code ' }, []);
  assert.equal(valid.request?.token, 'code');
  assert.equal(valid.request?.name, 'Robin');
});

test('all retained operation statuses require switch confirmation without altering the outbox', () => {
  const outbox = [entry('pending'), entry('rejected'), entry('conflict')];
  const before = JSON.stringify(outbox);
  for (const mode of ['create', 'join'] as const) {
    const result = prepareSetup({ ...values, mode }, outbox);
    assert.equal(result.request?.retainedCount, 3);
  }
  assert.equal(JSON.stringify(outbox), before);
  assert.match(householdSwitchMessage(3), /all 3 retained changes/);
  assert.match(householdSwitchMessage(3), /never be uploaded to the new household/);
  assert.match(localLossMessage(3), /including any rejected attempts/);
});

test('a confirmed setup request holds the reviewed names and code instead of a later draft', () => {
  const draft = { ...values, mode: 'join' as const };
  const result = prepareSetup(draft, [entry('rejected')]);
  draft.token = 'replacement'; draft.name = 'Another name';
  assert.equal(result.request?.token, 'INVITE');
  assert.equal(result.request?.name, 'Robin');
});

test('remote administration remains blocked for offline, expired and damaged credentials', () => {
  assert.equal(remoteActionReason({ online: true }), null);
  assert.match(remoteActionReason({ online: false })!, /internet/);
  assert.match(remoteActionReason({ online: true, sessionExpired: true })!, /same account/);
  assert.match(remoteActionReason({ online: true, credentialFailure: true })!, /damaged sign-in/);
  assert.match(remoteActionReason({ online: false, sessionExpired: true, credentialFailure: true })!, /damaged sign-in/);
});
