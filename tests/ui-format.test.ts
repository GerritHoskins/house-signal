import assert from 'node:assert/strict';
import test from 'node:test';
import type { Activity, Card, Operation } from '../src/domain/types';
import { actionText, nextReport, originalCardName, reportedCardName } from '../src/ui/format';

const card: Card = {
  id: 'card', householdId: 'household', name: 'Balcony plants', kind: 'last_done', preset: 'custom',
  actionLabel: 'Report repotted', freshnessHours: null, revision: 5, cycleId: null, phase: 'idle',
};

test('editing the report button changes future actions without relabeling accepted history', () => {
  const accepted: Pick<Activity, 'action' | 'actionLabel'> = { action: 'done', actionLabel: 'Report watered' };
  assert.equal(nextReport(card).label, 'Report repotted');
  assert.equal(actionText(accepted), 'Report watered');
});

test('pending and rejected report wording comes from the durable operation payload', () => {
  const payload: Extract<Operation, { kind: 'report' }>['payload'] = {
    cardId: card.id, cardName: 'Kitchen plants', action: 'done', actionLabel: 'Report watered', eventAt: '2026-11-07T09:00:00.000Z',
    cycleId: null, expectedRevision: 1,
  };
  assert.equal(actionText(payload), 'Report watered');
  assert.notEqual(actionText(payload), nextReport(card).label);
  assert.equal(payload.cardName, 'Kitchen plants');
});

test('a renamed card retains its original subject beside its past report', () => {
  assert.equal(reportedCardName({ cardName: 'Kitchen plants' }, card), 'Card name when reported: Kitchen plants');
  assert.equal(reportedCardName({ cardName: card.name }, card), null);
});

test('laundry transitions and audit actions retain their fixed meaning in history and conflicts', () => {
  for (const [action, expected] of [
    ['started', 'Laundry started'], ['finished', 'Cycle finished'], ['removed', 'Laundry removed'],
    ['corrected', 'Report withdrawn'], ['dismissed', 'Conflict dismissed'],
  ] as const) {
    assert.equal(actionText({ action, actionLabel: 'A later editable label' }), expected);
  }
});

test('legacy cached history without immutable fields discloses missing labels instead of borrowing current card text', () => {
  const legacy = { action: 'done' } as Activity;
  assert.equal(actionText(legacy), 'Original report label unavailable');
  assert.equal(originalCardName(legacy), 'Original card name unavailable');
  assert.equal(reportedCardName(legacy, card), 'Original card name unavailable');
  assert.notEqual(actionText(legacy), card.actionLabel);
  assert.notEqual(originalCardName(legacy), card.name);
});

test('legacy queued reports retain explicit missing-label wording through rejection', () => {
  const legacyPayload = {
    cardId: card.id, action: 'done', eventAt: '2026-11-07T09:00:00.000Z', cycleId: null, expectedRevision: 1,
  } as Extract<Operation, { kind: 'report' }>['payload'];
  assert.equal(`${originalCardName(legacyPayload)}: ${actionText(legacyPayload)}`,
    'Original card name unavailable: Original report label unavailable');
});
