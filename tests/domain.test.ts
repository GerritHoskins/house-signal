import assert from 'node:assert/strict';
import test from 'node:test';
import { activeReports, canCorrect, freshness, historyPage, latestReport, nextLaundryAction, unresolvedConflicts, validateCardConfig } from '../src/domain/rules';
import { suggestTemplates } from '../src/domain/templates';
import { activity, card, ids } from './storage-helper';

test('corrections recompute the latest report while preserving distinct reports and audit history', () => {
  const earlier = activity({ id: 'earlier', revision: 2 });
  const later = activity({ id: 'later', revision: 3, eventAt: '2026-11-06T08:00:00.000Z' });
  const correction = activity({ id: 'undo', revision: 4, action: 'corrected', targetId: 'later' });
  const all = [earlier, later, correction];
  assert.deepEqual(activeReports([earlier, later]).map(a => a.id), ['later', 'earlier']);
  assert.equal(latestReport(all, ids.card)?.id, 'earlier');
  assert.deepEqual(historyPage(all, ids.card, 1, 2).map(a => a.id), ['later', 'earlier']);
  assert.equal(canCorrect(correction, all, card()), false);
});

test('conflicts require an explicit dismissal and never become active reports', () => {
  const conflict = activity({ id: 'conflict', status: 'conflict', revision: 3 });
  assert.deepEqual(activeReports([conflict]), []);
  assert.equal(unresolvedConflicts([conflict]).length, 1);
  const dismissed = activity({ id: 'resolution', action: 'dismissed', targetId: 'conflict', revision: 4 });
  assert.equal(unresolvedConflicts([conflict, dismissed]).length, 0);
  assert.equal(historyPage([conflict, dismissed], ids.card).length, 2);
});

test('freshness reports unknown, outdated and clock disagreement without inventing activity', () => {
  const now = Date.parse('2026-11-08T08:00:00Z');
  assert.equal(freshness(card(), [], now).state, 'unknown');
  assert.equal(freshness(card(), [activity()], now).state, 'outdated');
  assert.equal(freshness(card({ freshnessHours: null }), [activity()], now).state, 'recent');
  assert.equal(freshness(card(), [activity({ eventAt: '2026-11-09T08:00:00Z' })], now).state, 'clock-skew');
});

test('laundry only offers deliberate transitions and reverses the latest active transition', () => {
  const laundry = card({ kind: 'laundry', preset: 'laundry', phase: 'started' });
  assert.equal(nextLaundryAction(laundry), 'finished');
  assert.equal(nextLaundryAction({ ...laundry, phase: 'finished' }), 'removed');
  assert.equal(nextLaundryAction({ ...laundry, phase: 'removed' }), 'started');
  const start = activity({ id: 'start', action: 'started', revision: 2 });
  const finish = activity({ id: 'finish', action: 'finished', revision: 3 });
  assert.equal(canCorrect(start, [start, finish], laundry), false);
  assert.equal(canCorrect(finish, [start, finish], laundry), true);
});

test('card configurations enforce bounded supported semantics', () => {
  assert.equal(validateCardConfig({ ...card(), name: ' Plants ' }).name, 'Plants');
  assert.throws(() => validateCardConfig({ ...card(), freshnessHours: 0 }));
  assert.throws(() => validateCardConfig({ ...card(), freshnessHours: 1.5 }));
  assert.throws(() => validateCardConfig({ ...card(), kind: 'event' }));
  assert.throws(() => validateCardConfig({ ...card(), actionLabel: ' ' }));
});

test('local template proposals are supported configurations without activity or interval inference', () => {
  assert.deepEqual(suggestTemplates('walk the dog'), []);
  assert.deepEqual(suggestTemplates('medication dose'), []);
  assert.equal(suggestTemplates('water plants')[0]?.kind, 'last_done');
  assert.equal(suggestTemplates('laundry')[0]?.kind, 'laundry');
  const proposals = suggestTemplates('Clean the filter');
  assert.deepEqual(proposals.map(p => p.kind), ['event', 'last_done']);
  for (const proposal of proposals) {
    assert.equal(proposal.freshnessHours, null);
    assert.equal('activities' in proposal, false);
    assert.doesNotThrow(() => validateCardConfig({ ...proposal, id: ids.card }));
  }
});
test('one template catalog serves suggestions and the card chooser', async () => {
  const { templateConfigs } = await import('../src/domain/templates');
  const { cardTemplates } = await import('../src/ui/editorState');
  assert.deepEqual(Object.keys(templateConfigs).sort(), ['event', 'last_done', 'laundry', 'plants', 'trash']);
  assert.deepEqual(cardTemplates.map(template => template.key).sort(), Object.keys(templateConfigs).sort());
  for (const template of cardTemplates) assert.equal(template.config, templateConfigs[template.key as keyof typeof templateConfigs], template.key);
  assert.deepEqual(suggestTemplates('water the plants'), [templateConfigs.plants]);
  assert.deepEqual(suggestTemplates('washing'), [templateConfigs.laundry]);
  assert.deepEqual(suggestTemplates('recycling day'), [templateConfigs.trash]);
  assert.deepEqual(suggestTemplates('take out the garbage'), [{ ...templateConfigs.trash, name: 'Trash' }]);
  assert.deepEqual(suggestTemplates('Clean the filter'), [{ ...templateConfigs.event, name: 'Clean the filter' }, { ...templateConfigs.last_done, name: 'Clean the filter' }]);
  assert.notEqual(suggestTemplates('washing')[0], templateConfigs.laundry, 'a suggestion is a copy');
});

test('snapshots, operations and acknowledgements are checked field by field', async () => {
  const { parseSnapshot, parseOperation, parseOperationResult, parseInvitation, parseId, parseOptionalId, parseIdentity } = await import('../src/domain/parse');
  const { activity, card, operation, snapshot } = await import('./storage-helper');
  const good = snapshot(3, [activity()]);
  assert.equal(parseSnapshot(good), good, 'a valid snapshot is returned as it is');
  const legacy = structuredClone(good) as any; delete legacy.activities[0].cardName; delete legacy.activities[0].actionLabel; legacy.activities[0].actorId = null;
  assert.doesNotThrow(() => parseSnapshot(legacy), 'copies saved before captured labels are still readable');
  const broken: [string, (draft: any) => void][] = [
    ['household', draft => { draft.household = null; }], ['household.id', draft => { draft.household.id = 7; }], ['household.revision', draft => { draft.household.revision = '3'; }],
    ['cursor', draft => { draft.cursor = 1.5; }], ['serverTime', draft => { delete draft.serverTime; }],
    ['members', draft => { draft.members = {}; }], ['members[0].displayName', draft => { delete draft.members[0].displayName; }], ['members[0].role', draft => { draft.members[0].role = 'guest'; }],
    ['cards[0]', draft => { draft.cards[0] = 'card'; }], ['cards[0].id', draft => { draft.cards[0].id = 12; }], ['cards[0].kind', draft => { draft.cards[0].kind = 'timer'; }],
    ['cards[0].preset', draft => { draft.cards[0].preset = 'pets'; }], ['cards[0].phase', draft => { draft.cards[0].phase = 'spinning'; }], ['cards[0].freshnessHours', draft => { draft.cards[0].freshnessHours = '24'; }],
    ['cards[0].revision', draft => { draft.cards[0].revision = null; }], ['cards[0].name', draft => { draft.cards[0].name = null; }],
    ['activities[0].id', draft => { draft.activities[0].id = null; }], ['activities[0].action', draft => { draft.activities[0].action = 'deleted'; }], ['activities[0].status', draft => { draft.activities[0].status = 'pending'; }],
    ['activities[0].revision', draft => { draft.activities[0].revision = 'two'; }], ['activities[0].eventAt', draft => { draft.activities[0].eventAt = 1; }], ['activities[0].targetId', draft => { draft.activities[0].targetId = 4; }],
  ];
  for (const [where, damage] of broken) { const draft = structuredClone(good); damage(draft); assert.throws(() => parseSnapshot(draft), new RegExp(where.replace(/[[\].]/g, '\\$&')), where); }
  for (const value of [null, 'text', [], 4]) assert.throws(() => parseSnapshot(value));

  const report = operation();
  const upsert = { id: report.id, householdId: report.householdId, kind: 'card.upsert', payload: { id: card().id, name: 'Plants', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null, expectedRevision: null } };
  const correct = { id: report.id, householdId: report.householdId, kind: 'correct', payload: { cardId: card().id, targetId: 'record', eventAt: report.payload.eventAt, expectedRevision: null } };
  for (const valid of [report, upsert, correct, { ...correct, kind: 'resolve' }]) assert.equal(parseOperation(valid), valid);
  const badOperations: unknown[] = [null, { ...report, id: 1 }, { ...report, kind: 'delete' }, { ...report, payload: null }, { ...report, payload: { ...report.payload, action: 'paused' } },
    { ...report, payload: { ...report.payload, cardId: 3 } }, { ...report, payload: { ...report.payload, expectedRevision: '1' } }, { ...upsert, payload: { ...upsert.payload, kind: 'timer' } },
    { ...upsert, payload: { ...upsert.payload, freshnessHours: 'x' } }, { ...correct, payload: { ...correct.payload, targetId: null } }, { ...report, householdId: undefined }];
  for (const value of badOperations) assert.throws(() => parseOperation(value), /operation/);

  const accepted = { status: 'accepted', operationId: report.id, reason: null, revision: 4 };
  assert.equal(parseOperationResult(accepted), accepted);
  for (const value of [null, { ...accepted, status: 'done' }, { ...accepted, operationId: 4 }, { ...accepted, reason: 3 }, { ...accepted, revision: '4' }]) assert.throws(() => parseOperationResult(value));
  assert.doesNotThrow(() => parseOperationResult({ ...accepted, status: 'rejected', reason: 'Too late.', revision: null }));

  const invitation = { id: 'i', token: 'MAPLE-4821', expiresAt: '2026-11-08T12:00:00Z' };
  assert.equal(parseInvitation(invitation), invitation);
  for (const value of [null, { ...invitation, token: '' }, { ...invitation, expiresAt: 5 }]) assert.throws(() => parseInvitation(value));
  assert.equal(parseId('abc'), 'abc'); assert.throws(() => parseId('')); assert.throws(() => parseId(null));
  assert.equal(parseOptionalId(null), null); assert.equal(parseOptionalId('abc'), 'abc'); assert.throws(() => parseOptionalId(4));
  assert.deepEqual(parseIdentity({ userId: 'u', email: 'a@example.test', extra: 1 }), { userId: 'u', email: 'a@example.test' });
  for (const value of [null, { userId: 'u' }, { userId: 4, email: '' }]) assert.throws(() => parseIdentity(value));
});

test('card limits accept the last allowed value and refuse the next', () => {
  const named = (name: string) => validateCardConfig({ ...card(), name });
  assert.equal(named('n'.repeat(80)).name.length, 80);
  assert.equal(named(` ${'n'.repeat(80)} `).name.length, 80, 'surrounding spaces do not count');
  assert.throws(() => named('n'.repeat(81)), /between 1 and 80/);
  const labelled = (actionLabel: string) => validateCardConfig({ ...card(), actionLabel });
  assert.equal(labelled('a'.repeat(40)).actionLabel.length, 40);
  assert.throws(() => labelled('a'.repeat(41)), /between 1 and 40/);
  for (const hours of [1, 8760]) assert.equal(validateCardConfig({ ...card(), freshnessHours: hours }).freshnessHours, hours);
  assert.throws(() => validateCardConfig({ ...card(), freshnessHours: 8761 }), /1 to 8760/);
  for (const id of ['', 'card-1', '30000000-0000-0000-8000-000000000001', '30000000-0000-4000-7000-000000000001', `${ids.card}0`, ` ${ids.card}`]) {
    assert.throws(() => validateCardConfig({ ...card(), id }), /valid identifier/, `identifier "${id}"`);
  }
  const capitals = 'ABCDEF00-0000-4000-A000-000000000001';
  assert.equal(validateCardConfig({ ...card(), id: capitals }).id, capitals, 'capital letters are accepted');
});

test('freshness turns at exactly the interval, and tolerates a clock up to a minute behind', () => {
  const reported = Date.parse(activity().eventAt), day = 24 * 3_600_000;
  const at = (nowMs: number) => freshness(card(), [activity()], nowMs);
  assert.equal(at(reported + day - 1).state, 'recent');
  assert.deepEqual([at(reported + day).state, at(reported + day).ageMs], ['outdated', day]);
  assert.deepEqual([at(reported - 60_000).state, at(reported - 60_000).ageMs], ['recent', 0], 'a report up to a minute ahead counts as just made');
  assert.deepEqual([at(reported - 60_001).state, at(reported - 60_001).ageMs], ['clock-skew', null]);
  assert.equal(freshness(card(), [activity({ eventAt: 'yesterday' })], reported).state, 'clock-skew');
});
