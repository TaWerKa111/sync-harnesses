import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  deepEqual,
  expandEnv,
  expandHome,
  expandUserPath,
  isPlainObject,
  resolveUserPath,
  tomlKey,
  tomlString,
} from '../src/util.mjs';

test('deepEqual compares nested JSON-like values structurally', () => {
  assert.equal(deepEqual({ a: [1, { b: 'c' }] }, { a: [1, { b: 'c' }] }), true);
  assert.equal(deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
  assert.equal(deepEqual({ a: 1 }, { a: 2 }), false);
  assert.equal(deepEqual([1, 2], [2, 1]), false);
  assert.equal(deepEqual({ a: 1 }, { a: 1, b: undefined }), false);
  assert.equal(deepEqual(null, {}), false);
  assert.equal(deepEqual([], {}), false);
});

test('isPlainObject rejects arrays and null', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject('x'), false);
});

test('expandEnv expands defined ${VAR} references and leaves unknown ones intact', () => {
  assert.equal(expandEnv('${BASE}/x/${MISSING}', { BASE: '/base' }), '/base/x/${MISSING}');
  assert.equal(expandEnv('a/${EMPTY}/b', { EMPTY: '' }), 'a//b');
  assert.equal(expandEnv('$BASE/no-braces', { BASE: '/base' }), '$BASE/no-braces');
  assert.equal(expandEnv(42, { BASE: '/base' }), 42);
});

test('expandHome only expands a leading ~ or ~/', () => {
  assert.equal(expandHome('~', '/opt/u'), '/opt/u');
  assert.equal(expandHome('~/.config/app.json', '/opt/u'), path.join('/opt/u', '.config/app.json'));
  assert.equal(expandHome('/abs/~', '/opt/u'), '/abs/~');
  assert.equal(expandHome('~other/file', '/opt/u'), '~other/file');
});

test('resolveUserPath expands env and ~, then resolves relative to baseDir', () => {
  const opts = { home: '/opt/u', env: { XDG: '/xdg' }, baseDir: '/cfg' };
  assert.equal(resolveUserPath('~/.codex/AGENTS.md', opts), '/opt/u/.codex/AGENTS.md');
  assert.equal(resolveUserPath('${XDG}/opencode/opencode.json', opts), '/xdg/opencode/opencode.json');
  assert.equal(resolveUserPath('./rules', opts), '/cfg/rules');
  assert.equal(resolveUserPath('/absolute/path', opts), '/absolute/path');
  assert.equal(expandUserPath('~/${NOPE}', { home: '/h', env: {} }), '/h/${NOPE}');
});

test('tomlString escapes quotes, backslashes, control characters and newlines', () => {
  assert.equal(tomlString('plain'), '"plain"');
  assert.equal(tomlString('a"b\\c\nd\te'), '"a\\"b\\\\c\\nd\\te"');
  assert.equal(tomlString('bad\u0001char\r'), '"bad\\u0001char\\r"');
  assert.equal(tomlString('unicode ✓'), '"unicode ✓"');
});

test('tomlKey keeps bare keys and quotes anything else', () => {
  assert.equal(tomlKey('server_1-a'), 'server_1-a');
  assert.equal(tomlKey('a.b'), '"a.b"');
  assert.equal(tomlKey('with space'), '"with space"');
  assert.equal(tomlKey('quote"key'), '"quote\\"key"');
});
