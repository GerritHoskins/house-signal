import assert from 'node:assert/strict';
import test from 'node:test';
import type { Card } from '../src/domain/types';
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
