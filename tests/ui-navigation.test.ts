import assert from 'node:assert/strict';
import test from 'node:test';
import { makeEditorDraft } from '../src/ui/editorState';
import { initialNavigation, navigationReducer } from '../src/ui/navigation';
import { UiHarness } from './ui-harness';
import type { HouseSignalViewProps } from '../src/ui/types';

const draft = (id: string, mode: 'create' | 'edit') => makeEditorDraft({ id, name: id, kind: 'event', preset: 'custom', actionLabel: 'Report done', freshnessHours: null }, mode);
test('tab switches preserve independent creation and editing journeys and values', () => {
  const edit = { ...draft('existing', 'edit'), name: 'Unconfirmed rename', step: 'review' as const };
  const create = { ...draft('new', 'create'), actionLabel: 'Report fed', step: 'configure' as const };
  let state = navigationReducer(initialNavigation(), { type: 'edit', draft: edit });
  state = navigationReducer(state, { type: 'create', draft: create });
  for (const tab of ['household', 'home', 'explore'] as const) state = navigationReducer(state, { type: 'tab', tab });
  assert.equal(state.home, 'editor'); assert.equal(state.edit, edit); assert.equal(state.create, create);
});
test('saving a new card returns Home to its queued identity while retaining an unrelated edit', () => {
  const edit = draft('existing', 'edit');
  let state = navigationReducer(initialNavigation(), { type: 'edit', draft: edit });
  state = navigationReducer(state, { type: 'create', draft: draft('new', 'create') });
  state = navigationReducer(state, { type: 'saved-create', cardId: 'new' });
  assert.equal(state.tab, 'home'); assert.equal(state.home, 'board'); assert.equal(state.focusCardId, 'new');
  assert.equal(state.create, null); assert.equal(state.edit, edit);
  state = navigationReducer(state, { type: 'resume-edit' });
  assert.equal(state.home, 'editor'); assert.equal(state.selectedCardId, 'existing'); assert.equal(state.edit, edit);
});
test('saving an edit returns to the original history and does not destroy an Explore draft', () => {
  const create = draft('new', 'create');
  let state = navigationReducer(initialNavigation(), { type: 'create', draft: create });
  state = navigationReducer(state, { type: 'edit', draft: draft('existing', 'edit') });
  state = navigationReducer(state, { type: 'saved-edit', cardId: 'existing' });
  assert.equal(state.tab, 'home'); assert.equal(state.home, 'history'); assert.equal(state.selectedCardId, 'existing');
  assert.equal(state.edit, null); assert.equal(state.create, create);
});
test('an unfinished edit cannot be silently replaced by another card', () => {
  const state = navigationReducer(initialNavigation(), { type: 'edit', draft: draft('first', 'edit') });
  assert.equal(navigationReducer(state, { type: 'edit', draft: draft('other', 'edit') }), state);
});
test('deliberate discard clears only its own draft, leaving the other journey intact', () => {
  const edit = draft('existing', 'edit'), create = draft('new', 'create');
  let state = navigationReducer(initialNavigation(), { type: 'edit', draft: edit });
  state = navigationReducer(state, { type: 'create', draft: create });
  const discardCreate = navigationReducer(state, { type: 'discard-create' });
  assert.equal(discardCreate.create, null); assert.equal(discardCreate.edit, edit);
  const discardEdit = navigationReducer(state, { type: 'discard-edit' });
  assert.equal(discardEdit.edit, null); assert.equal(discardEdit.create, create); assert.equal(discardEdit.home, 'history');
});
test('late native input updates preserve the selected tab and cannot resurrect a discarded draft', () => {
  const create = draft('new', 'create');
  let state = navigationReducer(initialNavigation(), { type: 'create', draft: create });
  state = navigationReducer(state, { type: 'tab', tab: 'household' });
  state = navigationReducer(state, { type: 'update-create', draft: { ...create, name: 'Last input' } });
  assert.equal(state.tab, 'household'); assert.equal(state.create?.name, 'Last input');
  state = navigationReducer(state, { type: 'discard-create' });
  assert.equal(navigationReducer(state, { type: 'update-create', draft: create }), state);
});

function viewProps(): HouseSignalViewProps {
  const noop = async () => {};
  return { configured: true, loading: false, busy: false, session: { userId: 'alex', email: 'alex@example.test' },
    local: { snapshot: { household: { id: 'home', name: 'Maple House', ownerId: 'alex', revision: 1 }, members: [{ id: 'alex', displayName: 'Alex', role: 'owner' }],
      cards: [{ id: 'plants', householdId: 'home', name: 'Kitchen herbs', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null, revision: 1, cycleId: null, phase: 'idle' }],
      activities: [], cursor: 1, serverTime: '2026-11-07T12:00:00Z' }, outbox: [], lastSyncedAt: null, accessRevoked: false },
    syncing: false, online: true, error: null, notice: null, invitation: null,
    onSendCode: noop, onVerifyCode: noop, onCreateHousehold: noop, onJoinHousehold: noop, onSaveCard: noop, onReport: noop, onCorrect: noop, onResolve: noop,
    onSync: noop, onInvite: noop, onRevokeInvites: noop, onRemoveMember: noop, onLeave: noop, onExport: noop, onDeleteHousehold: noop, onDeleteAccount: noop, onSignOut: noop, onResetLocalSession: noop, onClearMessage() {},
  };
}
test('returning from a card history asks Home to focus that card, and a tab change lets go of it', () => {
  let state = navigationReducer(initialNavigation(), { type: 'history', cardId: 'plants' });
  state = navigationReducer(state, { type: 'board' });
  assert.equal(state.home, 'board'); assert.equal(state.focusCardId, 'plants');
  assert.equal(navigationReducer(state, { type: 'board' }).focusCardId, null);
  assert.equal(navigationReducer(state, { type: 'tab', tab: 'household' }).focusCardId, null);
});
test('each new screen takes screen-reader focus on its title, and going back restores it', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  ui.mount(HouseSignalView, viewProps());
  assert.equal(ui.accessibilityFocus.length, 0, 'launch leaves focus to the system');
  const moved = (text: string) => { const count = ui.accessibilityFocus.length; return () => { assert.equal(ui.accessibilityFocus.length, count + 1, text); assert.equal(ui.focusedText(), text); }; };
  let check = moved('Kitchen herbs'); ui.press('View Kitchen herbs history'); check();
  assert.match(ui.text(), /Shared history/);
  check = moved('Edit card details'); ui.press('Edit card details'); check();
  check = moved('Kitchen herbs'); assert.equal(ui.back(), true); check();
  assert.match(ui.text(), /Shared history/);
  check = moved('Kitchen herbs'); assert.equal(ui.back(), true); check();
  assert.doesNotMatch(ui.text(), /Shared history/);
  check = moved('Your household'); ui.press('Household'); check();
  check = moved('Choose a card'); ui.press('Explore'); check();
  check = moved('Maple House'); ui.press('Home'); check();
  assert.equal(ui.back(), false, 'back on the Home board leaves the app');
  ui.press('Household'); check = moved('Maple House'); ui.press('Home'); check();
  ui.press('Explore'); const before = ui.accessibilityFocus.length;
  ui.press('Plants. A small note for the green things you share.');
  assert.equal(ui.accessibilityFocus.length, before + 1, 'only the opened template takes focus'); assert.notEqual(ui.focusedText(), 'Choose a card');
  ui.dispose();
});
test('the escape gesture goes back one step and closes an open dialog', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  ui.mount(HouseSignalView, viewProps());
  ui.press('View Kitchen herbs history'); ui.press('Edit card details'); ui.fill('Card name', 'Window herbs');
  ui.escape(); assert.match(ui.text(), /Discard this draft\?/);
  ui.escape(); assert.doesNotMatch(ui.text(), /Discard this draft\?/); assert.equal(ui.find('Card name', 'TextInput').value, 'Window herbs');
  ui.press('Household'); ui.escape(); assert.match(ui.text(), /Window herbs|Edit card details/);
  ui.dispose();
});
test('back and escape on the code step return to email entry instead of leaving the app', async () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  ui.mount(HouseSignalView, { ...viewProps(), session: null, local: { snapshot: null, outbox: [], lastSyncedAt: null, accessRevoked: false } });
  assert.equal(ui.back(), false, 'the email step is the first screen');
  ui.fill('Your email', 'alex@example.test'); ui.press('Send sign-in code'); await ui.settle();
  ui.fill('Sign-in code', '123456');
  assert.equal(ui.back(), true); assert.equal(ui.find('Your email', 'TextInput').value, 'alex@example.test');
  assert.equal(ui.back(), false);
  ui.press('Send sign-in code'); await ui.settle(); ui.escape();
  assert.equal(ui.find('Your email', 'TextInput').value, 'alex@example.test');
  ui.dispose();
});
test('a reconnect form left on its code step does not capture back while the board is shown', async () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  ui.mount(HouseSignalView, { ...viewProps(), sessionExpired: true });
  ui.press('Reconnect your account'); ui.press('Send sign-in code'); await ui.settle(); ui.fill('Sign-in code', '123456');
  ui.press('Keep recording');
  assert.equal(ui.back(), false, 'the board is the first screen');
  ui.press('Reconnect your account'); assert.equal(ui.find('Sign-in code', 'TextInput').value, '123456');
  assert.equal(ui.back(), true); assert.equal(ui.find('Send sign-in code').props.disabled, false);
  assert.equal(ui.back(), true); assert.match(ui.text(), /Maple House/);
  ui.dispose();
});
test('card history follows the shared rules when a withdrawal or dismissal is filed under another card', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = viewProps();
  const record = { operationId: 'op', householdId: 'home', cardId: 'plants', cardName: 'Kitchen herbs', action: 'done', actionLabel: 'Report watered', actorId: 'alex', actorName: 'Alex', source: 'human',
    eventAt: '2026-11-07T09:00:00Z', acceptedAt: '2026-11-07T09:01:00Z', cycleId: null, targetId: null, status: 'accepted', reason: null } as const;
  input.local.snapshot!.activities = [
    { ...record, id: 'kept', revision: 1 }, { ...record, id: 'kept-too', revision: 7 }, { ...record, id: 'open-too', revision: 8, status: 'conflict' }, { ...record, id: 'withdrawn', revision: 2 }, { ...record, id: 'attempt', revision: 3, status: 'conflict' }, { ...record, id: 'open', revision: 4, status: 'conflict' },
    { ...record, id: 'withdrawal', revision: 5, cardId: 'other', action: 'corrected', targetId: 'withdrawn' }, { ...record, id: 'dismissal', revision: 6, cardId: 'other', action: 'dismissed', targetId: 'attempt' },
  ];
  ui.mount(HouseSignalView, input); ui.press('View Kitchen herbs history');
  const shown = (label: string) => ui.nodes.filter(node => !node.hidden && node.type === 'Pressable' && node.props.accessibilityLabel === label).length;
  assert.equal(shown('Withdraw report'), 2, 'only reports that still count can be withdrawn');
  assert.equal(shown('Dismiss attempt'), 2, 'only attempts that are still open can be dismissed');
  const tags = (text: string) => ui.nodes.filter(node => !node.hidden && node.type === 'Text' && node.text === text).length;
  assert.deepEqual([tags('Withdrawn'), tags('Dismissed'), tags('Not applied')], [1, 1, 2]);
  ui.dispose();
});
