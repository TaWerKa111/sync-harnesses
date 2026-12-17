import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeTmpDir, writeFile } from './helpers.mjs';
import { defaultMarkers, extractRuleBlock, loadRuleBlock, syncRuleBlocks, upsertBlock } from '../src/rules.mjs';

const BLOCK = { start: '<!-- s:start -->', end: '<!-- s:end -->', block: '<!-- s:start -->\nnew\n<!-- s:end -->' };

test('defaultMarkers produces deterministic HTML comment markers', () => {
  assert.deepEqual(defaultMarkers('team'), {
    start: '<!-- sync-harnesses:team:start -->',
    end: '<!-- sync-harnesses:team:end -->',
  });
});

test('extractRuleBlock wraps plain markdown in the configured markers', () => {
  const out = extractRuleBlock('# Title\n\n- one\n- two\n\n', {
    start: '<!-- a:start -->',
    end: '<!-- a:end -->',
  });
  assert.equal(out, '<!-- a:start -->\n# Title\n\n- one\n- two\n<!-- a:end -->');
});

test('extractRuleBlock normalizes CRLF and strips a UTF-8 BOM', () => {
  const out = extractRuleBlock('\uFEFF# Title\r\n\r\nBody\r\n', {
    start: '<!-- a:start -->',
    end: '<!-- a:end -->',
  });
  assert.equal(out, '<!-- a:start -->\n# Title\n\nBody\n<!-- a:end -->');
});

test('extractRuleBlock extracts only the marked block when markers exist in the source', () => {
  const source = 'leading notes\n<!-- a:start -->\n# Inner\n<!-- a:end -->\ntrailing notes\n';
  const out = extractRuleBlock(source, { start: '<!-- a:start -->', end: '<!-- a:end -->' });
  assert.equal(out, '<!-- a:start -->\n# Inner\n<!-- a:end -->');
});

test('extractRuleBlock rejects malformed, duplicate, and empty sources', () => {
  const markers = { start: '<!-- a:start -->', end: '<!-- a:end -->' };
  assert.throws(() => extractRuleBlock('<!-- a:start -->\nonly start\n', markers), /Malformed markers/);
  assert.throws(() => extractRuleBlock('only end\n<!-- a:end -->\n', markers), /Malformed markers/);
  assert.throws(
    () => extractRuleBlock('<!-- a:end -->\nbackwards\n<!-- a:start -->\n', markers),
    /Malformed markers/,
  );
  assert.throws(
    () =>
      extractRuleBlock(
        '<!-- a:start -->\none\n<!-- a:end -->\n<!-- a:start -->\ntwo\n<!-- a:end -->\n',
        markers,
      ),
    /Duplicate start marker/,
  );
  assert.throws(() => extractRuleBlock('  \n\n', markers), /empty/);
});

test('loadRuleBlock reads from disk and reports missing sources', (t) => {
  const dir = makeTmpDir(t);
  const source = writeFile(path.join(dir, 'rule.md'), '# Rule\n');
  const block = loadRuleBlock({ start: '<!-- a:start -->', end: '<!-- a:end -->' }, source);
  assert.equal(block, '<!-- a:start -->\n# Rule\n<!-- a:end -->');

  const missing = path.join(dir, 'nope.md');
  assert.throws(
    () => loadRuleBlock({ start: '<!-- a:start -->', end: '<!-- a:end -->' }, missing),
    (err) => err.message.includes('Rule source not found') && err.message.includes(missing),
  );
});

test('upsertBlock appends to an empty file with a trailing newline', () => {
  assert.equal(upsertBlock('', BLOCK), `${BLOCK.block}\n`);
});

test('upsertBlock appends to existing content separated by a blank line', () => {
  const out = upsertBlock('# Notes\n\nKeep this.\n\n\n', BLOCK);
  assert.equal(out, `# Notes\n\nKeep this.\n\n${BLOCK.block}\n`);
});

test('upsertBlock replaces a block in place and preserves prefix and suffix', () => {
  const text = '# Notes\n\n<!-- s:start -->\nstale\n<!-- s:end -->\n\nfooter stays\n';
  const out = upsertBlock(text, BLOCK);
  assert.equal(out, `# Notes\n\n${BLOCK.block}\n\nfooter stays\n`);
});

test('upsertBlock removes duplicate marker blocks and keeps surrounding content', () => {
  const text = '# Notes\n\n<!-- s:start -->\nold\n<!-- s:end -->\n\n<!-- s:start -->\ndup\n<!-- s:end -->\n\nfooter\n';
  const out = upsertBlock(text, BLOCK);
  assert.equal(out, `# Notes\n\n${BLOCK.block}\n\nfooter\n`);
  assert.equal(out.split(BLOCK.start).length - 1, 1);
  assert.equal(upsertBlock(out, BLOCK), out);
});

test('upsertBlock deduplicates adjacent blocks without a blank separator', () => {
  const text = '<!-- s:start -->\nold\n<!-- s:end -->\n<!-- s:start -->\ndup\n<!-- s:end -->\n';
  const out = upsertBlock(text, BLOCK);
  assert.equal(out.split(BLOCK.start).length - 1, 1);
  assert.equal(out.includes('dup'), false);
  assert.equal(out.endsWith('\n'), true);
  assert.equal(upsertBlock(out, BLOCK), out);
});

test('upsertBlock rejects malformed markers without modifying the file', () => {
  assert.throws(() => upsertBlock('prefix\n<!-- s:start -->\nno end\n', BLOCK), /Malformed markers/);
  assert.throws(() => upsertBlock('<!-- s:end -->\n<!-- s:start -->\n', BLOCK), /Malformed markers/);
  assert.throws(
    () => upsertBlock('<!-- s:start -->\nold\n<!-- s:end -->\n\n<!-- s:start -->\nno end\n', BLOCK),
    /Malformed duplicate markers/,
  );
});

test('upsertBlock rejects nested start markers instead of deleting content between them', () => {
  const nested = 'prefix\n<!-- s:start -->\nfirst\n<!-- s:start -->\nsecond\n<!-- s:end -->\nfooter\n';
  assert.throws(() => upsertBlock(nested, BLOCK), /Malformed markers/);
  assert.throws(
    () => upsertBlock('<!-- s:start -->\nold\n<!-- s:end -->\nstray end\n<!-- s:end -->\n', BLOCK),
    /Malformed markers/,
  );
});

test('upsertBlock treats regex-special marker text literally', () => {
  const special = {
    start: '[[start]] (x) .*',
    end: '[[end]] (y) .*',
    block: '[[start]] (x) .*\nbody\n[[end]] (y) .*',
  };
  const out = upsertBlock('notes\n', special);
  assert.equal(out, `notes\n\n${special.block}\n`);
  assert.equal(upsertBlock(out, special), out);
});

test('syncRuleBlocks converges on empty and existing files', () => {
  const first = syncRuleBlocks(null, [BLOCK]);
  assert.equal(first.changed, true);
  assert.equal(first.content, `${BLOCK.block}\n`);

  const second = syncRuleBlocks(first.content, [BLOCK]);
  assert.equal(second.changed, false);
  assert.equal(second.content, `${BLOCK.block}\n`);

  const existing = syncRuleBlocks('# User notes\n', [BLOCK]);
  assert.equal(existing.changed, true);
  assert.equal(existing.content, `# User notes\n\n${BLOCK.block}\n`);

  const converged = syncRuleBlocks(existing.content, [BLOCK]);
  assert.equal(converged.changed, false);
  assert.equal(converged.content, existing.content);
});

test('syncRuleBlocks applies multiple blocks in order in one pass', () => {
  const other = { start: '<!-- t:start -->', end: '<!-- t:end -->', block: '<!-- t:start -->\ntwo\n<!-- t:end -->' };
  const out = syncRuleBlocks('# User\n', [BLOCK, other]);
  assert.equal(out.content, `# User\n\n${BLOCK.block}\n\n${other.block}\n`);
  assert.equal(syncRuleBlocks(out.content, [BLOCK, other]).changed, false);
});

test('syncRuleBlocks preserves user content added after a previous sync', () => {
  const synced = syncRuleBlocks('# Notes\n', [BLOCK]).content;
  const withUserTail = `${synced}\nAdded by hand later.\n`;
  const out = syncRuleBlocks(withUserTail, [BLOCK]);
  assert.equal(out.changed, false);
  assert.equal(out.content, withUserTail);
});

test('syncRuleBlocks repairs drift inside the markers and keeps outside content', () => {
  const synced = syncRuleBlocks('# Notes\n', [BLOCK]).content;
  const drifted = synced.replace('new', 'edited-by-hand') + '\nUser tail stays.\n';
  const out = syncRuleBlocks(drifted, [BLOCK]);
  assert.equal(out.changed, true);
  assert.equal(out.content, `${synced}\nUser tail stays.\n`);
});

test('syncRuleBlocks handles a file without a trailing newline when replacing', () => {
  const out = syncRuleBlocks('<!-- s:start -->\nold\n<!-- s:end -->', [BLOCK]);
  assert.equal(out.content, `${BLOCK.block}\n`);
  assert.equal(out.changed, true);
});
