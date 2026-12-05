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
