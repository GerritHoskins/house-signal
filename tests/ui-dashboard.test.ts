import assert from 'node:assert/strict';
import test from 'node:test';
import { UiHarness } from './ui-harness';
import { activitiesByCard, reportState } from '../src/ui/format';
import type { Activity, Card } from '../src/domain/types';
import type { HouseSignalViewProps } from '../src/ui/types';

const card = (id: string, overrides: Partial<Card> = {}): Card => ({ id, householdId: 'home', name: id, kind: 'last_done', preset: 'plants',
  actionLabel: 'Report watered', freshnessHours: 24, revision: 1, cycleId: null, phase: 'idle', ...overrides });
const activity = (id: string, cardId: string, revision: number, overrides: Partial<Activity> = {}): Activity => ({ id, operationId: `op-${id}`, householdId: 'home',
  cardId, cardName: cardId, actorId: 'alex', actorName: 'Alex', action: 'done', actionLabel: 'Report watered', source: 'human',
  eventAt: '2026-11-07T08:00:00.000Z', acceptedAt: '2026-11-07T08:01:00.000Z', revision, cycleId: null, targetId: null, status: 'accepted', reason: null, ...overrides });

function props(): HouseSignalViewProps {
  const noop = async () => {};
  return { configured: true, loading: false, busy: false, session: { userId: 'alex', email: 'alex@example.test' },
    local: { snapshot: { household: { id: 'home', name: 'Maple House', ownerId: 'alex', revision: 2 }, members: [{ id: 'alex', displayName: 'Alex', role: 'owner' }],
      cards: [card('Plants')], activities: [activity('a1', 'Plants', 2)], cursor: 2, serverTime: '2026-11-07T12:00:00Z' }, outbox: [], lastSyncedAt: null, accessRevoked: false },
    syncing: false, online: true, error: null, notice: null, invitation: null,
    onSendCode: noop, onVerifyCode: noop, onCreateHousehold: noop, onJoinHousehold: noop, onSaveCard: noop, onReport: noop, onCorrect: noop, onResolve: noop,
    onSync: noop, onInvite: noop, onRevokeInvites: noop, onRemoveMember: noop, onLeave: noop, onExport: noop, onDeleteHousehold: noop, onDeleteAccount: noop, onSignOut: noop, onResetLocalSession: noop, onClearMessage() {},
  };
}

test('the per-card index gives every card the same state as scanning the whole history', () => {
  const cards = [card('plants'), card('laundry', { kind: 'laundry', phase: 'started' }), card('empty')];
  const activities = [
    activity('p1', 'plants', 2), activity('p2', 'plants', 3),
    activity('withdraw-p2', 'plants', 4, { action: 'corrected', targetId: 'p2' }),
    activity('l1', 'laundry', 5, { action: 'started' }),
    activity('l2', 'laundry', 6, { action: 'finished', status: 'conflict' }),
    activity('l3', 'laundry', 7, { action: 'finished', status: 'conflict' }),
    activity('dismiss-l2', 'laundry', 8, { action: 'dismissed', targetId: 'l2' }),
    // A withdrawal filed under another card still counts against its target.
    activity('stray', 'empty', 9, { action: 'corrected', targetId: 'l1' }),
    activity('orphan', 'gone', 10),
  ];
  const index = activitiesByCard(activities);
  const now = Date.parse('2026-11-07T09:00:00.000Z');
  for (const item of cards) assert.deepEqual(reportState(item, index.get(item.id) ?? [], now), reportState(item, activities, now), item.id);
  assert.deepEqual(index.get('plants')?.map(item => item.id), ['p1', 'p2', 'withdraw-p2']);
  assert.equal(reportState(cards[0]!, index.get('plants')!, now).last?.id, 'p1');
  assert.equal(reportState(cards[1]!, index.get('laundry')!, now).last, null);
  assert.equal(reportState(cards[1]!, index.get('laundry')!, now).conflicts.length, 1);
});

test('the dashboard does not render again for unrelated parent updates or while another tab is open', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = props();
  ui.mount(HouseSignalView, input);
  const first = ui.renderCount('DashboardView');
  assert.ok(first >= 1);
  ui.render();
  assert.equal(ui.renderCount('DashboardView'), first, 'an identical parent render is skipped');
  ui.press('Explore'); ui.press('Plants. A small note for the green things you share.'); ui.press('Make this card mine');
  ui.fill('Card name', 'Window herbs'); ui.fill('Card name', 'Window herbs and basil');
  assert.equal(ui.renderCount('DashboardView'), first, 'typing in the editor leaves the dashboard alone');
  ui.update({ ...input, local: { ...input.local, snapshot: { ...input.local.snapshot!, household: { ...input.local.snapshot!.household, name: 'Birch House' } } } });
  assert.equal(ui.renderCount('DashboardView'), first, 'a hidden dashboard waits for its tab');
  ui.press('Home');
  assert.equal(ui.renderCount('DashboardView'), first + 1);
  assert.match(ui.text(), /Birch House/);
  assert.match(ui.text(), /Reported watered/);
  ui.dispose();
});
