import assert from 'node:assert/strict';
import test from 'node:test';
import { testDatabaseUri } from './paths';

const name = 'hs-native-11111111-1111-4111-8111-111111111111.sqlite';
test('native Android SQLite path becomes an absolute file URI', () => {
  assert.equal(testDatabaseUri('/data/user/0/test.package/files/SQLite', name), `file:///data/user/0/test.package/files/SQLite/${name}`);
});
test('native iOS paths retain exact decoded names and permitted sidecars', () => {
  const directory = '/var/mobile/Test App/100% #cache/SQLite/';
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const uri = new URL(testDatabaseUri(directory, name + suffix));
    assert.equal(uri.protocol, 'file:');
    assert.equal(uri.host, '');
    assert.equal(decodeURIComponent(uri.pathname), directory + name + suffix);
  }
});
test('cleanup URI rejects unrelated filenames and non-native or traversing directories', () => {
  for (const invalid of ['house-signal.sqlite', '../' + name, name + '.other', '']) assert.throws(() => testDatabaseUri('/tmp/SQLite', invalid));
  for (const invalid of ['relative/path', 'file:///tmp/SQLite', '/tmp/../SQLite', '/tmp/./SQLite', '/tmp/\u0000']) {
    assert.throws(() => testDatabaseUri(invalid, name));
  }
});
