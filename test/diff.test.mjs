import test from 'node:test';
import assert from 'node:assert/strict';
import { diffOps, splitLines, unifiedDiff } from '../src/diff.mjs';

test('splitLines keeps line endings and handles a missing trailing newline', () => {
  assert.deepEqual(splitLines('a\nb'), ['a\n', 'b']);
  assert.deepEqual(splitLines('a\nb\n'), ['a\n', 'b\n']);
  assert.deepEqual(splitLines(''), []);
});

test('unifiedDiff renders a replacement hunk with context', () => {
  const diff = unifiedDiff('a\nb\n', 'a\nc\n', 'old', 'new');
  assert.equal(
    diff,
    ['--- old', '+++ new', '@@ -1,2 +1,2 @@', ' a', '-b', '+c', ''].join('\n'),
  );
});

test('unifiedDiff renders a new file against /dev/null', () => {
  const diff = unifiedDiff('', 'x\ny\n', '/dev/null', 'new');
  assert.equal(
    diff,
    ['--- /dev/null', '+++ new', '@@ -0,0 +1,2 @@', '+x', '+y', ''].join('\n'),
  );
});

test('unifiedDiff renders a full deletion', () => {
  const diff = unifiedDiff('x\ny\n', '', 'old', '/dev/null');
  assert.equal(
    diff,
    ['--- old', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-x', '-y', ''].join('\n'),
  );
});

test('unifiedDiff splits distant changes into separate hunks', () => {
  const oldLines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}\n`);
  const newLines = [...oldLines];
  newLines[1] = 'changed 2\n';
  newLines[10] = 'changed 11\n';
  const diff = unifiedDiff(oldLines.join(''), newLines.join(''), 'old', 'new');
  assert.equal((diff.match(/^@@ /gm) ?? []).length, 2);
  assert.match(diff, /-line 2\n\+changed 2\n/);
  assert.match(diff, /-line 11\n\+changed 11\n/);
  assert.match(diff, / line 3\n line 4\n line 5\n/);
});

test('unifiedDiff returns only headers for identical inputs', () => {
  assert.equal(unifiedDiff('same\n', 'same\n', 'a', 'b'), '--- a\n+++ b\n');
});

test('diffOps marks common lines with a space', () => {
  const ops = diffOps(splitLines('a\nb\n'), splitLines('a\nb\n'));
  assert.deepEqual(
    ops.map((op) => [op.type, op.line.trim()]),
    [
      [' ', 'a'],
      [' ', 'b'],
    ],
  );
});
