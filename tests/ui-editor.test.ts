import assert from 'node:assert/strict';
import test from 'node:test';
import type { Card } from '../src/domain/types';
import type { HouseSignalViewProps } from '../src/ui/types';
import { UiHarness } from './ui-harness';
import { cardTemplates, editorDirty, makeEditorDraft, previousEditorStep, saveReviewedDraft, validateEditor } from '../src/ui/editorState';

const plants = cardTemplates.find(template => template.key === 'plants')!;
const card: Card = { id: 'existing-card', householdId: 'home', name: 'Kitchen plants', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null, revision: 4, phase: 'idle', cycleId: null };

test('all five discovery templates start as previews without a suggested freshness interval', () => {
  assert.deepEqual(cardTemplates.map(template => template.key), ['plants', 'laundry', 'trash', 'event', 'last_done']);
  for (const template of cardTemplates) {
    const draft = makeEditorDraft(template.config);
    assert.equal(draft.step, 'preview');
    assert.equal(draft.hours, '');
    assert.equal(editorDirty(draft), false);
    assert.equal(validateEditor(draft).valid, true);
  }
});

test('preview and configuration cannot submit a card before explicit review confirmation', async () => {
  let saves = 0;
  const save = async () => { saves++; };
  const draft = makeEditorDraft(plants.config);
  await assert.rejects(saveReviewedDraft(draft, null, save), /Review the card/);
  await assert.rejects(saveReviewedDraft({ ...draft, step: 'configure' }, null, save), /Review the card/);
  assert.equal(saves, 0);
});

test('card validation identifies the exact field and applies the public name, action and whole-hour bounds', () => {
  const draft = makeEditorDraft(plants.config);
  for (const name of ['', '   ', 'x'.repeat(81)]) {
    assert.deepEqual(validateEditor({ ...draft, name }), { valid: false, field: 'name', message: 'Give the card a name between 1 and 80 characters.' });
  }
  for (const actionLabel of ['', '   ', 'x'.repeat(41)]) {
    const result = validateEditor({ ...draft, actionLabel });
    assert.equal(result.valid, false);
    if (!result.valid) assert.equal(result.field, 'actionLabel');
  }
  for (const hours of ['0', '-1', '1.5', '1e2', '8761', 'NaN']) {
    const result = validateEditor({ ...draft, hours });
    assert.equal(result.valid, false, hours);
    if (!result.valid) assert.equal(result.field, 'hours');
  }
  for (const [hours, expected] of [['', null], ['  ', null], ['1', 1], ['8760', 8760]] as const) {
    const result = validateEditor({ ...draft, hours, name: 'n'.repeat(80), actionLabel: 'a'.repeat(40) });
    assert.equal(result.valid, true);
    if (result.valid) {
      assert.equal(result.config.freshnessHours, expected);
      assert.equal(result.config.name.length, 80);
      assert.equal(result.config.actionLabel.length, 40);
    }
  }
});

test('editing keeps the existing card identity, type and preset even when a malformed draft proposes replacements', () => {
  const draft = makeEditorDraft(card, 'edit');
  assert.equal(draft.step, 'configure');
  const result = validateEditor({ ...draft, id: 'wrong-id', kind: 'event', preset: 'custom', name: ' Balcony plants ', actionLabel: ' Report repotted ' }, card);
  assert.equal(result.valid, true);
  if (result.valid) assert.deepEqual(result.config, { id: card.id, name: 'Balcony plants', actionLabel: 'Report repotted', kind: card.kind, preset: card.preset, freshnessHours: null });
  assert.equal(card.name, 'Kitchen plants');
  assert.equal(card.actionLabel, 'Report watered');
});

test('back navigation and dirty checks preserve typed values and treat an exact revert as clean', () => {
  const initial = makeEditorDraft(plants.config);
  const changed = { ...initial, name: 'Window herbs', hours: '48', step: 'review' as const };
  assert.equal(editorDirty(changed), true);
  const configure = previousEditorStep(changed)!;
  assert.equal(configure.step, 'configure');
  assert.equal(configure.name, 'Window herbs');
  assert.equal(configure.hours, '48');
  const preview = previousEditorStep(configure)!;
  assert.equal(preview.step, 'preview');
  assert.equal(preview.name, 'Window herbs');
  assert.equal(previousEditorStep(preview), null);
  assert.equal(previousEditorStep(makeEditorDraft(card, 'edit')), null);
  assert.equal(editorDirty({ ...changed, name: initial.name, hours: initial.hours }), false);
  assert.equal(initial.name, 'Plants');
  assert.equal(initial.initial.name, 'Plants');
});

test('successful confirmation waits for durable save and forwards the same preallocated card identity', async () => {
  const draft = { ...makeEditorDraft({ ...plants.config, id: 'new-card' }), step: 'review' as const };
  let release!: () => void;
  const durableSave = new Promise<void>(resolve => { release = resolve; });
  let completed = false;
  const result = saveReviewedDraft(draft, null, async config => {
    assert.equal(config.id, 'new-card');
    await durableSave;
  }).then(config => { completed = true; return config; });
  await Promise.resolve();
  assert.equal(completed, false);
  release();
  assert.equal((await result).id, 'new-card');
  assert.equal(completed, true);
});

test('failed confirmation preserves the reviewed draft so recovery can retry without inventing a saved card', async () => {
  const draft = { ...makeEditorDraft({ ...plants.config, id: 'stable-id' }), name: 'Kitchen herbs', hours: '48', step: 'review' as const };
  const before = structuredClone(draft);
  await assert.rejects(saveReviewedDraft(draft, null, async () => { throw new Error('Phone storage is unavailable.'); }), /Phone storage/);
  assert.deepEqual(draft, before);
  let calls = 0;
  const saved = await saveReviewedDraft(draft, null, async config => { calls++; assert.equal(config.id, 'stable-id'); });
  assert.equal(calls, 1);
  assert.equal(saved.name, 'Kitchen herbs');
  assert.equal(saved.freshnessHours, 48);
});

test('invalid reviewed values never reach the action callback', async () => {
  let called = false;
  const draft = { ...makeEditorDraft(plants.config), step: 'review' as const, hours: '0' };
  await assert.rejects(saveReviewedDraft(draft, null, async () => { called = true; }), /whole hours/);
  assert.equal(called, false);
});

function setupProps(): HouseSignalViewProps {
  const noop = async () => {};
  return { configured: true, loading: false, busy: false, session: { userId: 'alex', email: 'alex@example.test' },
    local: { snapshot: null, outbox: [], lastSyncedAt: null, accessRevoked: false },
    syncing: false, online: true, error: null, notice: null, invitation: null,
    onSendCode: noop, onVerifyCode: noop, onCreateHousehold: noop, onJoinHousehold: noop, onSaveCard: noop, onReport: noop, onCorrect: noop, onResolve: noop,
    onSync: noop, onInvite: noop, onRevokeInvites: noop, onRemoveMember: noop, onLeave: noop, onExport: noop, onDeleteHousehold: noop, onDeleteAccount: noop, onSignOut: noop, onResetLocalSession: noop, onClearMessage() {},
  };
}
/** Presses the keyboard's return key in a field. A key that moves on must keep the keyboard open. */
function returnKey(ui: UiHarness, label: string, key: string) {
  const field = ui.find(label, 'TextInput');
  assert.equal(field.props.returnKeyType, key, label);
  if (key === 'next') assert.equal(field.props.submitBehavior, 'submit', `${label} would close the keyboard`);
  field.props.onSubmitEditing(); ui.render();
}
test('household setup can be completed from the keyboard, creating or joining', async () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'); const input = setupProps(); const calls: string[] = [];
  input.onCreateHousehold = async () => { calls.push('create'); }; input.onJoinHousehold = async () => { calls.push('join'); };
  ui.mount(HouseSignalView, input);
  const name = ui.find('Your name in reports', 'TextInput').props;
  assert.deepEqual([name.autoComplete, name.textContentType, name.autoCapitalize], ['given-name', 'givenName', 'words']);
  ui.fill('Your name in reports', 'Alex'); returnKey(ui, 'Your name in reports', 'next'); assert.equal(ui.focusedField, 'Household name');
  ui.fill('Household name', 'Maple House'); returnKey(ui, 'Household name', 'done'); await ui.settle(); assert.deepEqual(calls, ['create']);
  ui.press('Join household');
  returnKey(ui, 'Your name in reports', 'next'); assert.equal(ui.focusedField, 'Invitation code');
  ui.fill('Invitation code', 'maple-token'); returnKey(ui, 'Invitation code', 'done'); await ui.settle(); assert.deepEqual(calls, ['create', 'join']);
  ui.dispose();
});
test('card details can be completed from the keyboard through to review', () => {
  for (const kind of ['event', 'laundry'] as const) {
    const ui = new UiHarness(), { CardEditor } = ui.load('src/ui/CardEditor.tsx'); const steps: string[] = [];
    const template = cardTemplates.find(item => item.key === kind)!;
    ui.mount(CardEditor, { card: null, draft: { ...makeEditorDraft(template.config), step: 'configure' as const }, busy: false, onChange: (draft: { step: string }) => steps.push(draft.step), onBack() {}, onCancel() {}, onSave: async () => {} });
    returnKey(ui, 'Card name', 'next');
    if (kind === 'event') { assert.equal(ui.focusedField, 'Report button label'); returnKey(ui, 'Report button label', 'next'); }
    assert.equal(ui.focusedField, 'Older report interval · optional');
    assert.deepEqual(steps, []); returnKey(ui, 'Older report interval · optional', 'done'); assert.deepEqual(steps, ['review']);
    ui.dispose();
  }
});
test('the template search runs from the keyboard and ignores an empty description', () => {
  const ui = new UiHarness(), { Explore } = ui.load('src/ui/Explore.tsx');
  ui.mount(Explore, { busy: false, onChoose() {} }); ui.press('Not sure where it fits?');
  returnKey(ui, 'What would you like to record?', 'search'); assert.deepEqual(ui.announcements, []);
  ui.fill('What would you like to record?', 'watering the balcony plants'); returnKey(ui, 'What would you like to record?', 'search');
  assert.equal(ui.announcements.length, 1); ui.find('Preview Plants');
  ui.dispose();
});
test('a field is read once: its visible label and hint are hidden from the screen reader', () => {
  const ui = new UiHarness(), { Field } = ui.load('src/ui/components.tsx');
  ui.mount(Field, { label: 'Card name', initialValue: '', hint: 'Up to 80 characters.' });
  const input = ui.find('Card name', 'TextInput'); assert.equal(input.props.accessibilityHint, 'Up to 80 characters.');
  const texts = ui.nodes.filter(node => node.type === 'Text'); assert.deepEqual(texts.map(node => node.text), ['Card name', 'Up to 80 characters.']);
  for (const text of texts) assert.deepEqual([text.props.accessible, text.props.importantForAccessibility], [false, 'no'], text.text);
  ui.dispose();
});
test('dragging any page that holds a field dismisses the keyboard', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  const holdsField = (scroll: { path: string }) => ui.nodes.some(node => node.type === 'TextInput' && node.path.startsWith(`${scroll.path}/`));
  const check = (where: string) => { const pages = ui.nodes.filter(node => node.type === 'ScrollView' && holdsField(node)); assert.ok(pages.length > 0, where); for (const page of pages) assert.equal(page.props.keyboardDismissMode, 'on-drag', where); };
  ui.mount(HouseSignalView, { ...setupProps(), session: null }); check('sign-in');
  ui.update(setupProps()); check('setup');
  const shared = setupProps(); shared.local.snapshot = { household: { id: 'home', name: 'Maple House', ownerId: 'alex', revision: 1 }, members: [{ id: 'alex', displayName: 'Alex', role: 'owner' }], cards: [card], activities: [], cursor: 1, serverTime: '2026-11-07T12:00:00Z' };
  ui.update({ ...shared, sessionExpired: true }); ui.press('View Kitchen plants history'); ui.press('Edit card details'); check('card edit');
  ui.press('Explore'); ui.press('Not sure where it fits?'); check('explore');
  ui.press('Reconnect your account'); check('reconnect');
  ui.dispose();
});
