import assert from 'node:assert/strict';
import test from 'node:test';
import { makeEditorDraft } from '../src/ui/editorState';
import { initialNavigation, navigationReducer } from '../src/ui/navigation';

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
