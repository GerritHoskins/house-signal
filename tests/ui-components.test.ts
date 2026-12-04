import assert from 'node:assert/strict';
import test from 'node:test';
import { UiHarness } from './ui-harness';
import { makeEditorDraft } from '../src/ui/editorState';
import type { HouseSignalViewProps } from '../src/ui/types';

function deferred() { let resolve!: () => void, reject!: (error: Error) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function props(): HouseSignalViewProps {
  const noop = async () => {};
  return { configured: true, loading: false, busy: false, session: { userId: 'alex', email: 'alex@example.test' },
    local: { snapshot: { household: { id: 'home', name: 'Maple House', ownerId: 'alex', revision: 1 }, members: [{ id: 'alex', displayName: 'Alex', role: 'owner' }], cards: [], activities: [], cursor: 1, serverTime: '2026-11-07T12:00:00Z' }, outbox: [], lastSyncedAt: null, accessRevoked: false },
    syncing: false, online: true, error: null, notice: null, invitation: null,
    onSendCode: noop, onVerifyCode: noop, onCreateHousehold: noop, onJoinHousehold: noop, onSaveCard: noop, onReport: noop, onCorrect: noop, onResolve: noop,
    onSync: noop, onInvite: noop, onRevokeInvites: noop, onRemoveMember: noop, onLeave: noop, onExport: noop, onDeleteHousehold: noop, onDeleteAccount: noop, onSignOut: noop, onResetLocalSession: noop, onClearMessage() {},
  };
}
test('real confirmation callback runs once and stays latched until successful dismissal renders', async () => {
  const ui = new UiHarness(), { ConfirmDialog } = ui.load('src/ui/components.tsx');
  const work = deferred(); let calls = 0, closed = 0;
  ui.mount(ConfirmDialog, { visible: true, title: 'Withdraw?', message: 'The original remains.', confirmLabel: 'Save withdrawal', onConfirm: () => { calls++; return work.promise; }, onCancel: () => closed++ });
  const handler = ui.find('Save withdrawal').props.onPress;
  handler(); handler(); ui.render(); assert.equal(calls, 1); assert.equal(closed, 0);
  work.resolve(); await ui.settle(); assert.equal(closed, 1);
  handler(); await ui.settle(); assert.equal(calls, 1); ui.dispose();
});
test('real confirmation failure keeps the decision open and allows a deliberate retry', async () => {
  const ui = new UiHarness(), { ConfirmDialog } = ui.load('src/ui/components.tsx'); let closed = 0, calls = 0;
  ui.mount(ConfirmDialog, { visible: true, title: 'Withdraw?', message: 'The original remains.', confirmLabel: 'Save withdrawal', onConfirm: async () => { calls++; throw new Error('Disk unavailable'); }, onCancel: () => closed++ });
  ui.press('Save withdrawal'); await ui.settle(); assert.equal(closed, 0); assert.match(ui.text(), /Disk unavailable/);
  ui.press('Save withdrawal'); await ui.settle(); assert.equal(calls, 2); assert.equal(closed, 0); ui.dispose();
});
test('real editor confirms only once while saving and retains review after a failed durable write', async () => {
  const ui = new UiHarness(), { CardEditor } = ui.load('src/ui/CardEditor.tsx');
  const draft = { ...makeEditorDraft({ id: 'new', name: 'Kitchen herbs', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null }), step: 'review' };
  const work = deferred(); let saves = 0, navigated = 0;
  ui.mount(CardEditor, { card: null, draft, busy: false, onChange() {}, onSave: () => { saves++; return work.promise; }, onSaved: () => navigated++, onBack() {}, onCancel() {} });
  const handler = ui.find('Confirm & add card').props.onPress; handler(); handler(); ui.render(); assert.equal(saves, 1);
  work.reject(new Error('Disk unavailable')); await ui.settle(); assert.equal(navigated, 0); assert.match(ui.text(), /Review your new card/); assert.match(ui.text(), /Kitchen herbs/);
  assert.match(ui.text(), /Disk unavailable/); assert.match(ui.text(), /Your reviewed details are kept/);
  assert.equal(ui.find('Confirm & add card').props.disabled, false); ui.dispose();
});
test('recovery keeps the requested-code stage and native input while hidden and across tab changes', async () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  const input = { ...props(), sessionExpired: true }; let sends = 0;
  input.onSendCode = async () => { sends++; };
  ui.mount(HouseSignalView, input); ui.press('Reconnect your account'); ui.press('Send sign-in code'); await ui.settle();
  ui.fill('Sign-in code', '000000'); ui.press('Keep recording'); ui.press('Household'); ui.press('Explore'); ui.press('Reconnect your account');
  assert.equal(ui.find('Sign-in code', 'TextInput').value, '000000'); assert.equal(sends, 1); assert.ok(ui.keyboardDismissals >= 3); ui.dispose();
});
test('tab switches retain real editor values and an account boundary removes them', async () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = props();
  ui.mount(HouseSignalView, input); ui.press('Explore'); ui.press('Plants. A small note for the green things you share.'); ui.press('Make this card mine'); ui.fill('Card name', 'Window herbs');
  ui.press('Household'); ui.press('Explore'); assert.equal(ui.find('Card name', 'TextInput').value, 'Window herbs');
  ui.update({ ...input, session: { userId: 'other', email: 'other@example.test' } }); ui.press('Explore');
  assert.match(ui.text(), /Choose a card/); assert.doesNotMatch(ui.text(), /Window herbs/); ui.dispose();
});
test('invalid real setup form focuses the field and retains values when switching modes', () => {
  const ui = new UiHarness(), { SetupScreen } = ui.load('src/ui/AccessScreens.tsx');
  ui.mount(SetupScreen, { ...props(), local: { snapshot: null, outbox: [], accessRevoked: false, lastSyncedAt: null } });
  ui.press('Create our household'); assert.equal(ui.focusedField, 'Your name in reports');
  ui.fill('Your name in reports', 'Robin'); ui.fill('Household name', 'Window House'); ui.press('Join household'); ui.fill('Invitation code', 'expired'); ui.press('Create household');
  assert.equal(ui.find('Your name in reports', 'TextInput').value, 'Robin'); assert.equal(ui.find('Household name', 'TextInput').value, 'Window House');
  ui.press('Join household'); assert.equal(ui.find('Invitation code', 'TextInput').value, 'expired'); ui.dispose();
});

test('newly queued card is measured against a native view reference and scrolled into view', async () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = props();
  input.onSaveCard = async draft => {
    input.local = { ...input.local, outbox: [{ operation: { id: 'queued', householdId: 'home', kind: 'card.upsert', payload: { ...draft, id: draft.id!, expectedRevision: null } }, status: 'pending', error: null, createdAt: '2026-11-07T12:00:00Z' }] };
    ui.update(input);
  };
  ui.mount(HouseSignalView, input); ui.press('Explore'); ui.press('Plants. A small note for the green things you share.'); ui.press('Make this card mine');
  ui.fill('Card name', 'Kitchen herbs'); ui.press('Review card'); ui.press('Confirm & add card'); await ui.settle();
  assert.match(ui.text(), /Kitchen herbs/); assert.ok(ui.scrollCalls.some(call => call.y === 396)); ui.dispose();
});

test('cancelling a household switch never calls the destructive scope-changing action', async () => {
  const ui = new UiHarness(), { SetupScreen } = ui.load('src/ui/AccessScreens.tsx'); const input = props(); let creates = 0;
  input.local = { snapshot: null, accessRevoked: true, lastSyncedAt: null, outbox: [{ operation: { id: 'retained', householdId: 'old-home', kind: 'report', payload: { cardId: 'plants', cardName: 'Kitchen plants', actionLabel: 'Report misted', action: 'done', eventAt: '2026-11-07T12:00:00Z', cycleId: null, expectedRevision: 1 } }, status: 'rejected', error: 'Membership ended', createdAt: '2026-11-07T12:00:00Z' }] };
  input.onCreateHousehold = async () => { creates++; };
  ui.mount(SetupScreen, input); ui.press('Join or create a household'); ui.fill('Your name in reports', 'Robin'); ui.press('Create our household');
  assert.match(ui.text(), /Switch households\?/); assert.equal(creates, 0); ui.press('Keep retained changes'); await ui.settle();
  assert.equal(creates, 0); assert.match(ui.text(), /Kitchen plants/); assert.match(ui.text(), /Report misted/); assert.equal(input.local.outbox.length, 1); ui.dispose();
});

/** The banner must not be inside a scroll view, and must not take part in the layout of what is. */
function assertPinned(ui: UiHarness, where: string) {
  const dismiss = ui.find('Dismiss message');
  const scrolls = ui.nodes.filter(node => node.type === 'ScrollView');
  assert.ok(scrolls.length > 0, where);
  assert.ok(scrolls.every(scroll => !dismiss.path.startsWith(`${scroll.path}/`)), `${where}: feedback scrolls with the page`);
  const layer = ui.nodes.filter(node => !node.hidden && dismiss.path.startsWith(`${node.path}/`))
    .find(node => Object.assign({}, ...[node.props.style].flat(3).filter(Boolean)).position === 'absolute');
  assert.ok(layer, `${where}: feedback takes part in page layout`);
}
test('action feedback is pinned over the page on every tab instead of scrolling with it', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = props();
  ui.mount(HouseSignalView, { ...input, error: 'The report could not be saved.' });
  for (const tab of ['Home', 'Explore', 'Household']) {
    ui.press(tab); assert.match(ui.text(), /The report could not be saved\./); assertPinned(ui, tab);
  }
  ui.update({ ...input, notice: 'Outstanding invitations revoked.' });
  assert.match(ui.text(), /Outstanding invitations revoked\./); assertPinned(ui, 'notice');
  ui.update({ ...input, notice: 'Saved on this phone. Sharing is pending until the server accepts it.' });
  assert.throws(() => ui.find('Dismiss message'), /found 0/);
  ui.dispose();
});
test('feedback is pinned on the sign-in and setup screens and its button dismisses it', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = props(); let cleared = 0;
  input.local = { snapshot: null, outbox: [], accessRevoked: false, lastSyncedAt: null };
  input.onClearMessage = () => { cleared++; };
  ui.mount(HouseSignalView, { ...input, error: 'Invitation unavailable.' });
  assertPinned(ui, 'setup'); ui.press('Dismiss message'); assert.equal(cleared, 1);
  ui.update({ ...input, session: null, error: 'That code did not work.' }); assertPinned(ui, 'sign-in');
  ui.dispose();
});

// The harness runs as Android, where a live region that mounts together with its text is not reliably read.
const said = (ui: UiHarness, text: RegExp) => ui.announcements.filter(message => text.test(message)).length;
test('a field error is announced when it appears and when it changes, not on every render', () => {
  const ui = new UiHarness(), { Field } = ui.load('src/ui/components.tsx');
  const field = { label: 'Your name', initialValue: '' };
  ui.mount(Field, field); assert.deepEqual(ui.announcements, []);
  ui.update({ ...field, error: 'Enter a name.' }); ui.update({ ...field, error: 'Enter a name.' });
  assert.deepEqual(ui.announcements, ['Enter a name.']);
  ui.update({ ...field, error: 'Use 60 characters or fewer.' }); ui.update(field);
  assert.deepEqual(ui.announcements, ['Enter a name.', 'Use 60 characters or fewer.']);
  ui.dispose();
});
test('a failed confirmation is announced on each failed attempt', async () => {
  const ui = new UiHarness(), { ConfirmDialog } = ui.load('src/ui/components.tsx');
  ui.mount(ConfirmDialog, { visible: true, title: 'Withdraw?', message: 'The original remains.', confirmLabel: 'Save withdrawal', onConfirm: async () => { throw new Error('Disk unavailable'); }, onCancel() {} });
  ui.press('Save withdrawal'); await ui.settle(); assert.equal(said(ui, /Disk unavailable/), 1);
  ui.press('Save withdrawal'); await ui.settle(); assert.equal(said(ui, /Disk unavailable/), 2);
  ui.dispose();
});
test('a share sheet that fails to open is announced', async () => {
  const ui = new UiHarness(), { HouseholdSettings } = ui.load('src/ui/HouseholdSettings.tsx');
  ui.mount(HouseholdSettings, { ...props(), invitation: { token: 'maple-token', expiresAt: '2026-11-08T12:00:00Z' } });
  ui.press('Share existing invitation'); await ui.settle(); assert.deepEqual(ui.announcements, []);
  ui.shareFails = true; ui.press('Share existing invitation'); await ui.settle();
  assert.equal(said(ui, /Could not open sharing/), 1); assert.match(ui.text(), /Could not open sharing/);
  ui.dispose();
});
test('template search results are announced, including an empty result', () => {
  const ui = new UiHarness(), { Explore } = ui.load('src/ui/Explore.tsx');
  ui.mount(Explore, { busy: false, onChoose() {} });
  ui.press('Not sure where it fits?');
  ui.fill('What would you like to record?', 'watering the balcony plants'); ui.press('Find a template');
  const found = ui.nodes.filter(node => !node.hidden && node.type === 'Pressable' && /^Preview /.test(node.props.accessibilityLabel ?? '')).map(node => String(node.props.accessibilityLabel).replace('Preview ', ''));
  assert.ok(found.length > 0);
  assert.equal(ui.announcements.length, 1);
  assert.match(ui.announcements[0]!, new RegExp(`^${found.length} template${found.length === 1 ? '' : 's'} suggested`));
  for (const name of found) assert.ok(ui.announcements[0]!.includes(name), name);
  ui.fill('What would you like to record?', 'airing the duvets'); ui.press('Find a template');
  assert.equal(ui.announcements[1], '2 templates suggested: airing the duvets.', 'both custom types share the name');
  ui.fill('What would you like to record?', 'feeding the dog'); ui.press('Find a template');
  assert.match(ui.text(), /No supported template fits/);
  assert.equal(ui.announcements.length, 3); assert.match(ui.announcements[2]!, /^No supported template fits/);
  ui.dispose();
});
test('action feedback is announced once and no live region is mounted together with its text', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = props();
  ui.mount(HouseSignalView, input); ui.announcements.length = 0;
  ui.update({ ...input, error: 'The report could not be saved.' }); ui.update({ ...input, error: 'The report could not be saved.' });
  assert.deepEqual(ui.announcements, ['The report could not be saved.']);
  ui.update({ ...input, notice: 'Saved on this phone. Sharing is pending until the server accepts it.' });
  assert.equal(said(ui, /^Saved on this phone\./), 1);
  ui.update({ ...input, sessionExpired: true, error: 'Your session has expired.' }); ui.press('Reconnect your account');
  assert.equal(said(ui, /^Your session has expired\.$/), 1);
  assert.deepEqual(ui.nodes.filter(node => node.props.accessibilityLiveRegion).map(node => node.path), []);
  ui.dispose();
});
test('a card detail that fails validation is announced once', () => {
  const ui = new UiHarness(), { CardEditor } = ui.load('src/ui/CardEditor.tsx');
  const draft = { ...makeEditorDraft({ name: '', kind: 'event', preset: 'custom', actionLabel: 'Report done', freshnessHours: null }), step: 'configure' as const };
  ui.mount(CardEditor, { card: null, draft, busy: false, onChange() {}, onBack() {}, onCancel() {}, onSave: async () => {} });
  ui.press('Review card');
  assert.equal(ui.announcements.length, 1); assert.ok(ui.text().includes(ui.announcements[0]!));
  ui.dispose();
});
test('a card that could not be saved is announced', async () => {
  const ui = new UiHarness(), { CardEditor } = ui.load('src/ui/CardEditor.tsx');
  const draft = { ...makeEditorDraft({ name: 'Herbs', kind: 'event', preset: 'custom', actionLabel: 'Report done', freshnessHours: null }), step: 'review' as const };
  ui.mount(CardEditor, { card: null, draft, busy: false, onChange() {}, onBack() {}, onCancel() {}, onSave: async () => { throw new Error('Disk unavailable'); } });
  ui.press('Confirm & add card'); await ui.settle();
  assert.equal(ui.announcements.length, 1); assert.ok(ui.text().includes(ui.announcements[0]!));
  ui.dispose();
});

/** Where the tabs sit, and the width left for one label, worked out from the rendered styles. */
function tabLabelRoom(width: number, fontScale: number) {
  const ui = new UiHarness(); ui.window = { width, height: 844, fontScale, scale: 1 };
  const { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  ui.mount(HouseSignalView, props());
  const flat = (style: unknown) => Object.assign({}, ...[typeof style === 'function' ? style({ pressed: false }) : style].flat(4).filter(Boolean));
  const list = ui.nodes.find(node => node.props.accessibilityRole === 'tablist')!, bar = flat(list.props.style);
  const tab = flat(ui.find('Household').props.style), text = flat(ui.nodes.find(node => node.type === 'Text' && node.text === 'Household')!.props.style);
  const inner = (bar.width ?? width) - 2 * bar.padding, sidePadding = 2 * (tab.paddingHorizontal ?? tab.padding);
  const layout = bar.width ? 'rail' : bar.flexDirection === 'column' ? 'stacked' : 'row';
  const room = layout === 'row' ? (inner - 2 * bar.gap) / 3 - sidePadding : layout === 'stacked' ? inner - sidePadding - 24 - tab.gap : inner - sidePadding;
  ui.dispose();
  return { layout, room, lineHeight: text.lineHeight };
}
test('no tab label breaks mid-word at any text size', () => {
  // "Household" in semibold 14 pt is about 70 pt wide at 1.0x; 72 leaves a margin.
  const household = 72;
  for (const width of [320, 360, 390, 430, 800, 1024]) for (let step = 20; step <= 62; step++) {
    const fontScale = step / 20, { layout, room } = tabLabelRoom(width, fontScale);
    assert.ok(room >= household * fontScale, `${width} pt at ${fontScale}x: ${layout} leaves ${room.toFixed(1)} pt`);
  }
});
test('tabs stay in one row at moderate text sizes and have a line height', () => {
  for (const fontScale of [1, 1.2, 1.4]) assert.equal(tabLabelRoom(390, fontScale).layout, 'row', `${fontScale}x`);
  for (const fontScale of [1.6, 2, 3.1]) assert.equal(tabLabelRoom(390, fontScale).layout, 'stacked', `${fontScale}x`);
  assert.equal(tabLabelRoom(800, 1).layout, 'rail'); assert.equal(tabLabelRoom(800, 1.6).layout, 'rail');
  assert.ok(tabLabelRoom(390, 1).lineHeight >= 18);
});

test('the control that opens card history and editing has visible text and a full touch target', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = props();
  input.local.snapshot!.cards = [{ id: 'plants', householdId: 'home', name: 'Kitchen herbs', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null, revision: 1, cycleId: null, phase: 'idle' }];
  ui.mount(HouseSignalView, input);
  const flat = (style: unknown) => Object.assign({}, ...[typeof style === 'function' ? style({ pressed: false }) : style].flat(4).filter(Boolean));
  const control = ui.find('View Kitchen herbs history'), inside = (node: { path: string }) => node.path.startsWith(`${control.path}/`);
  assert.deepEqual(ui.nodes.filter(node => node.type === 'Text' && inside(node)).map(node => node.text), ['History']);
  const style = flat(control.props.style);
  assert.ok(style.minHeight >= 48 && style.minWidth >= 48); assert.equal(style.width, undefined, 'a fixed width would clip the label at large text');
  const row = ui.nodes.filter(node => control.path.startsWith(`${node.path}/`)).at(-1)!;
  assert.equal(flat(row.props.style).flexWrap, 'wrap', 'the control moves below the report button when both do not fit');
  ui.press('View Kitchen herbs history'); assert.match(ui.text(), /Shared history/);
  ui.dispose();
});
