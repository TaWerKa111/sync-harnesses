import test from 'node:test';
import assert from 'node:assert/strict';
import { detectIndent, findMatchingBrace, findTopLevelObjectOpen, insertIntoObject } from '../src/json-edit.mjs';

test('detectIndent finds the first indented property line', () => {
  assert.equal(detectIndent('{\n  "a": 1\n}\n'), '  ');
  assert.equal(detectIndent('{\n    "a": 1\n}\n'), '    ');
  assert.equal(detectIndent('{\n\t"a": 1\n}\n'), '\t');
  assert.equal(detectIndent('{"a":1}'), '  ');
  assert.equal(detectIndent(null), '  ');
});

test('findTopLevelObjectOpen finds the requested top-level property only', () => {
  const text = '{\n  "nested": {\n    "mcp": {}\n  },\n  "mcp": {\n    "a": 1\n  }\n}\n';
  const open = findTopLevelObjectOpen(text, 'mcp');
  assert.notEqual(open, -1);
  assert.equal(text[open], '{');
  // The found brace is the second "mcp" occurrence, not the nested one.
  assert.equal(text.indexOf('"mcp"', open) > open, false);
  assert.equal(text.slice(open, open + 12), '{\n    "a": 1');
  const close = findMatchingBrace(text, open);
  assert.equal(text[close], '}');
  assert.equal(text.slice(open, close + 1).includes('"a": 1'), true);
});

test('findTopLevelObjectOpen handles strings containing braces and escaped quotes', () => {
  const text = '{\n  "tricky": "brace } and \\" quote",\n  "mcp": {}\n}\n';
  const open = findTopLevelObjectOpen(text, 'mcp');
  assert.notEqual(open, -1);
  assert.equal(findMatchingBrace(text, open), open + 1);
  assert.equal(findTopLevelObjectOpen(text, 'missing'), -1);
});

test('insertIntoObject inserts into an empty container preserving 2-space indentation', () => {
  const before = '{\n  "mcp": {}\n}\n';
  const out = insertIntoObject(before, 'mcp', 'demo', { enabled: true }, '  ');
  assert.equal(
    out,
    ['{', '  "mcp": {', '    "demo": {', '      "enabled": true', '    }', '  }', '}', ''].join('\n'),
  );
  assert.deepEqual(JSON.parse(out), { mcp: { demo: { enabled: true } } });
});

test('insertIntoObject adds a property after existing ones without reformatting anything', () => {
  const before = [
    '{',
    '    "mcp": {',
    '        "existing": {',
    '            "enabled": true',
    '        }',
    '    },',
    '    "theme": "dark"',
    '}',
    '',
  ].join('\n');
  const out = insertIntoObject(before, 'mcp', 'new', { command: ['node'], env: { A: '1' } }, '   ');
  assert.deepEqual(JSON.parse(out), {
    mcp: { existing: { enabled: true }, new: { command: ['node'], env: { A: '1' } } },
    theme: 'dark',
  });
  assert.equal(out.startsWith(before.slice(0, before.indexOf('        }\n    },') + '        }'.length)), true);
  assert.equal(out.includes('        "existing": {\n            "enabled": true\n        },\n'), true);
  assert.equal(out.endsWith('    },\n    "theme": "dark"\n}\n'), true);
});

test('insertIntoObject expands an inline empty container', () => {
  const out = insertIntoObject('{"mcp":{}}', 'mcp', 'a', { x: 1 });
  assert.notEqual(out, null);
  assert.deepEqual(JSON.parse(out), { mcp: { a: { x: 1 } } });
});

test('insertIntoObject returns null when the layout cannot be edited safely', () => {
  assert.equal(insertIntoObject('{"mcp":{"existing":{}}}', 'mcp', 'a', { x: 1 }), null);
  assert.equal(insertIntoObject('{\n  "other": {}\n}\n', 'mcp', 'a', { x: 1 }), null);
  assert.equal(insertIntoObject('{\n  "mcp": []\n}\n', 'mcp', 'a', { x: 1 }), null);
  assert.equal(insertIntoObject('{\n  "mcp": {\n    "a": 1\n  }\n', 'mcp', 'b', { x: 1 }), null);
});

test('insertIntoObject validates that the result stays parseable JSON', () => {
  const before = '{\n  "mcp": {\n    "a": true\n  }\n}\n';
  const out = insertIntoObject(before, 'mcp', 'b', { x: 1 }, '  ');
  assert.notEqual(out, null);
  assert.deepEqual(JSON.parse(out), { mcp: { a: true, b: { x: 1 } } });
});
