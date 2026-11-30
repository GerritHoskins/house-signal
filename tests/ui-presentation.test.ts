import assert from 'node:assert/strict';
import test from 'node:test';
import type { Activity, Card, OutboxEntry, Operation } from '../src/domain/types';
import { clockDisagrees, historyRelationship, queuePresentation, reportBlock, reportState, reportWording } from '../src/ui/format';

const reportedAt = '2026-11-07T09:00:00.000Z';
const sharedAt = '2026-11-07T09:01:00.000Z';
const now = Date.parse('2026-11-07T12:00:00.000Z');
const card: Card = { id: 'card', householdId: 'house', name: 'Kitchen herbs', kind: 'last_done', preset: 'plants', actionLabel: 'Report repotted', freshnessHours: 48, revision: 4, cycleId: null, phase: 'idle' };
const original: Activity = { id: 'original', operationId: 'accepted-operation', householdId: 'house', cardId: 'card', cardName: 'Balcony plants', action: 'done', actionLabel: 'Report watered', actorId: 'sam', actorName: 'Sam', source: 'human', eventAt: reportedAt, acceptedAt: sharedAt, revision: 2, cycleId: null, targetId: null, status: 'accepted', reason: null };
const queued = (operation: Operation, status: OutboxEntry['status'] = 'pending'): OutboxEntry => ({ operation, status, error: null, createdAt: '2026-11-07T11:00:00.000Z' });
const reportOperation: Operation = { id: 'report-pending', householdId: 'house', kind: 'report', payload: { cardId: 'card', cardName: 'Balcony plants', action: 'done', actionLabel: 'Report watered', eventAt: reportedAt, cycleId: null, expectedRevision: 1 } };
const withdrawal: Operation = { id: 'withdraw-pending', householdId: 'house', kind: 'correct', payload: { cardId: 'card', targetId: original.id, eventAt: '2026-11-07T11:00:00.000Z', expectedRevision: null } };
const dismissal: Operation = { ...withdrawal, id: 'dismiss-pending', kind: 'resolve' };

test('pending copy distinguishes each operation while the accepted report remains unchanged', () => {
  const history = [original];
  const before = structuredClone(history);
  const report = queuePresentation(queued(reportOperation), history);
  assert.equal(report.title, 'Report saved on this phone');
  assert.match(report.detail, /last shared report is unchanged/);
  assert.equal(report.subject, 'Balcony plants · Report watered');
  const correction = queuePresentation(queued(withdrawal), history);
  assert.equal(correction.title, 'Withdrawal saved on this phone');
  assert.match(correction.detail, /original report still counts/);
  assert.match(correction.subject!, /Sam$/);
  const resolved = queuePresentation(queued(dismissal), history);
  assert.equal(resolved.title, 'Dismissal saved on this phone');
  assert.match(resolved.detail, /shared laundry cycle is unchanged/);
  assert.equal(reportState(card, history, now).last?.id, original.id);
  assert.deepEqual(history, before);
});

test('pending creation and editing cannot be described as activity reports', () => {
  const operation: Operation = { id: 'create', householdId: 'house', kind: 'card.upsert', payload: { id: card.id, name: card.name, kind: card.kind, preset: card.preset, actionLabel: card.actionLabel, freshnessHours: card.freshnessHours, expectedRevision: null } };
  const creation = queuePresentation(queued(operation));
  assert.equal(creation.title, 'Card saved on this phone');
  assert.match(creation.detail, /No activity was recorded/);
  assert.match(creation.detail, /Reporting opens after sharing/);
  const edit = queuePresentation(queued({ ...operation, payload: { ...operation.payload, expectedRevision: 4 } }));
  assert.equal(edit.title, 'Card changes saved on this phone');
  assert.match(edit.detail, /shared card stays unchanged/);
  assert.match(edit.detail, /earlier reports keep their wording/);
});

test('revoked rejected attempts retain captured subjects, reasons and absent-link honesty', () => {
  const failed = { ...queued(reportOperation, 'rejected'), error: 'Household access ended.' };
  const presentation = queuePresentation(failed);
  assert.equal(presentation.title, 'Activity report · not shared');
  assert.equal(presentation.subject, 'Balcony plants · Report watered');
  assert.equal(presentation.detail, 'Household access ended.');
  const correction = queuePresentation(queued(withdrawal, 'rejected'));
  assert.equal(correction.title, 'Report withdrawal · not shared');
  assert.equal(correction.subject, null);
  assert.equal(correction.target, null);
});

test('another accepted correction prevents pending copy claiming the original still counts', () => {
  const correction: Activity = { ...original, id: 'correction', operationId: 'corrected', action: 'corrected', targetId: original.id, revision: 3, actorName: 'Alex' };
  assert.match(queuePresentation(queued(withdrawal), [original, correction]).detail, /has not changed shared history/);
  assert.equal(reportState(card, [original, correction], now).last, null);
});

test('human audit relationships use original actor and wording after a card rename', () => {
  const correction: Activity = { ...original, id: 'correction', operationId: 'corrected', action: 'corrected', targetId: original.id, revision: 3, actorName: 'Alex' };
  assert.equal(historyRelationship(original, [original, correction]), 'Sam reported “watered”');
  assert.equal(historyRelationship(correction, [original, correction]), 'Alex withdrew Sam’s “watered” report');
  assert.equal(historyRelationship({ ...correction, action: 'dismissed' }, [original]), 'Alex dismissed Sam’s “watered” attempt');
  assert.match(historyRelationship(correction, []), /details are unavailable/);
  assert.doesNotMatch(historyRelationship(correction, [original]), /repotted|Kitchen herbs/);
});

test('clock disagreement includes an event later than acceptance even when it is now in the past', () => {
  assert.equal(clockDisagrees(original, now), false);
  assert.equal(clockDisagrees({ eventAt: '2026-11-07T10:05:00.000Z', acceptedAt: '2026-11-07T10:00:00.000Z' }, now), true);
  assert.equal(clockDisagrees({ eventAt: '2026-11-07T13:00:00.000Z', acceptedAt: '2026-11-07T13:01:00.000Z' }, now), true);
  assert.equal(clockDisagrees({ eventAt: 'missing', acceptedAt: sharedAt }, now), true);
});

test('history order remains acceptance order across clock disagreement and audit rows', () => {
  const future: Activity = { ...original, id: 'future', operationId: 'future-op', revision: 1, eventAt: '2026-11-08T10:00:00.000Z' };
  const correction: Activity = { ...original, id: 'correction', operationId: 'corrected', action: 'corrected', targetId: future.id, revision: 3 };
  const state = reportState(card, [future, original, correction], now);
  assert.deepEqual(state.history.map(item => item.id), ['correction', 'original', 'future']);
  assert.equal(state.last?.id, original.id);
});

test('compact wording keeps custom labels and discloses legacy missing labels', () => {
  assert.equal(reportWording(original), 'watered');
  assert.equal(reportWording({ action: 'done', actionLabel: 'Changed filter' }), 'Changed filter');
  assert.equal(reportWording({ action: 'done' } as Activity), 'Original report label unavailable');
  assert.equal(reportWording({ action: 'finished', actionLabel: 'A later name' }), 'cycle finished');
});

test('reporting is blocked while a card edit or a laundry change waits to be shared', () => {
  const edit: Operation = { id: 'edit-pending', householdId: 'house', kind: 'card.upsert', payload: { id: card.id, name: 'Herbs', kind: card.kind, preset: card.preset, actionLabel: card.actionLabel, freshnessHours: card.freshnessHours, expectedRevision: card.revision } };
  const laundry: Card = { ...card, id: 'laundry', kind: 'laundry', preset: 'laundry' };
  const laundryReport: Operation = { ...reportOperation, id: 'laundry-pending', payload: { ...reportOperation.payload, cardId: laundry.id, action: 'started' } };
  assert.equal(reportBlock(card, []), null);
  assert.match(reportBlock(card, [queued(edit)])!, /card change/);
  assert.equal(reportBlock(card, [queued(reportOperation)]), null, 'a queued report alone does not block another report');
  assert.equal(reportBlock(card, [queued(edit, 'rejected')]), null, 'a rejected edit no longer changes the card revision');
  assert.equal(reportBlock(laundry, [queued(edit)]), null, 'an edit to another card is unrelated');
  assert.match(reportBlock(laundry, [queued(laundryReport)])!, /laundry change/);
});
