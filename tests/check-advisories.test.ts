import assert from 'node:assert/strict';
import test from 'node:test';
import { blockingAdvisories, exemptions, type AuditReport, type Exemption } from '../scripts/check-advisories';

const url = 'https://github.com/advisories/GHSA-test-test-test';
const exemption: Exemption = { url, package: 'parser', version: '3.1.1', reviewBy: '2027-01-31', reason: 'Not reachable.' };
const report = (severity: string, overrides: { url?: string; nodes?: string[] } = {}): AuditReport => ({ vulnerabilities: {
  parser: { via: [{ url: overrides.url ?? url, title: 'Parser flaw', severity }], nodes: overrides.nodes ?? ['node_modules/parser'] },
  // npm marks dependents high too; they only name the package that carries the advisory.
  tooling: { via: ['parser'], nodes: ['node_modules/tooling'] },
} });
const lockfile = { packages: { 'node_modules/parser': { version: '3.1.1' }, 'node_modules/tooling/node_modules/parser': { version: '4.0.0' } } };
const check = (input: AuditReport, today = '2026-12-22', allowed = [exemption]) => blockingAdvisories(input, lockfile, allowed, today);

test('high and critical advisories block; lower ones do not', () => {
  for (const severity of ['high', 'critical', 'something new']) assert.equal(check(report(severity), '2026-12-22', []).length, 1, severity);
  for (const severity of ['info', 'low', 'moderate']) assert.deepEqual(check(report(severity), '2026-12-22', []), [], severity);
});

test('an exemption covers its own advisory and package only', () => {
  assert.deepEqual(check(report('high')), []);
  assert.equal(check(report('high', { url: `${url}-other` })).length, 1);
  assert.equal(check(report('high'), '2026-12-22', [{ ...exemption, package: 'tooling' }]).length, 1);
});

test('an exemption ends when any installed copy has another version', () => {
  assert.match(check(report('high', { nodes: ['node_modules/parser', 'node_modules/tooling/node_modules/parser'] }))[0]!, /covers 3\.1\.1 only/);
  assert.equal(check(report('high', { nodes: ['node_modules/missing'] })).length, 1);
  assert.equal(check(report('high', { nodes: [] })).length, 1);
});

test('an exemption ends after its review date', () => {
  assert.deepEqual(check(report('high'), '2027-01-31'), []);
  assert.match(check(report('high'), '2027-02-01')[0]!, /due for review by 2027-01-31/);
});

test('a failed audit is an error, not a clean result', () => {
  assert.throws(() => check({ error: { summary: 'registry unavailable' } }), /registry unavailable/);
  assert.throws(() => check({}), /no result/);
});

test('every exemption gives a reason and a comparable review date', () => {
  for (const item of exemptions) {
    assert.ok(item.reason.length > 20, item.url);
    assert.match(item.reviewBy, /^\d{4}-\d{2}-\d{2}$/);
  }
});
