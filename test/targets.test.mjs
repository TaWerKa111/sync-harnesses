import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeTmpDir, writeFile } from './helpers.mjs';
import { validateConfig } from '../src/config.mjs';
import { buildTargets } from '../src/targets.mjs';

function workspace(t, raw) {
  const root = makeTmpDir(t);
  const configDir = path.join(root, 'config');
  const home = path.join(root, 'home');
  const config = validateConfig(raw, path.join(configDir, 'sync-harnesses.config.json'));
  return { root, configDir, home, config };
}

test('buildTargets resolves rule and MCP paths relative to the config directory and home', (t) => {
  const { configDir, home, config } = workspace(t, {
    rules: [{ id: 'one', targets: ['~/.codex/AGENTS.md', './local/AGENTS.md'] }],
    mcp: {
      servers: { demo: { command: 'node' } },
      targets: [{ type: 'cursor', path: './.cursor/mcp.json' }],
    },
  });
  writeFile(path.join(configDir, 'rules', 'one.md'), '# One\n');
  const targets = buildTargets(config, { home, env: {} });
  assert.deepEqual(
    targets.map((target) => [target.kind, target.path, target.optional]),
    [
      ['rules', path.join(home, '.codex/AGENTS.md'), false],
      ['rules', path.join(configDir, 'local/AGENTS.md'), false],
      ['mcp-cursor', path.join(configDir, '.cursor/mcp.json'), false],
    ],
  );
  const synced = targets[0].sync(null);
  assert.equal(synced.content, '<!-- sync-harnesses:one:start -->\n# One\n<!-- sync-harnesses:one:end -->\n');
  assert.equal(targets[0].sync(synced.content).changed, false);
});

test('buildTargets groups rules targeting the same file in order and ANDs optional flags', (t) => {
  const { configDir, home, config } = workspace(t, {
    rules: [
      {
        id: 'first',
        targets: [
          './shared.md',
          { path: './only-both-optional.md', optional: true },
          { path: './mixed-optional.md', optional: true },
        ],
      },
      {
        id: 'second',
        targets: [
          './shared.md',
          { path: './only-both-optional.md', optional: true },
          { path: './mixed-optional.md', optional: false },
        ],
      },
    ],
  });
  writeFile(path.join(configDir, 'rules', 'first.md'), 'First body\n');
  writeFile(path.join(configDir, 'rules', 'second.md'), 'Second body\n');

  const targets = buildTargets(config, { home, env: {} });
  assert.deepEqual(
    targets.map((target) => [path.basename(target.path), target.optional]),
    [
      ['shared.md', false],
      ['only-both-optional.md', true],
      ['mixed-optional.md', false],
    ],
  );
  const result = targets[0].sync('# User notes\n');
  assert.equal(
    result.content,
    [
      '# User notes',
      '',
      '<!-- sync-harnesses:first:start -->',
      'First body',
      '<!-- sync-harnesses:first:end -->',
      '',
      '<!-- sync-harnesses:second:start -->',
      'Second body',
      '<!-- sync-harnesses:second:end -->',
      '',
    ].join('\n'),
  );
  assert.equal(targets[0].sync(result.content).changed, false);
});

test('buildTargets supports a rulesDir override for relative rule sources', (t) => {
  const { root, configDir, home, config } = workspace(t, {
    rulesDir: './missing-rules',
    rules: [{ id: 'one', source: 'one.md', targets: ['~/.x/AGENTS.md'] }],
  });
  const overrideDir = path.join(root, 'override-rules');
  writeFile(path.join(overrideDir, 'one.md'), 'Override body\n');
  const targets = buildTargets(config, { home, env: {}, rulesDirOverride: overrideDir });
  assert.match(targets[0].sync(null).content, /Override body/);
  assert.equal(path.join(configDir, 'missing-rules', 'one.md').includes('missing'), true);
});

test('buildTargets expands ${VAR} and ~ in rule and MCP target paths', (t) => {
  const { configDir, home, config } = workspace(t, {
    rules: [{ id: 'one', targets: ['${CUSTOM_DIR}/AGENTS.md'] }],
    mcp: {
      servers: { demo: { command: 'node' } },
      targets: [{ type: 'codex', path: '~/cfg/${SUB}/config.toml' }],
    },
  });
  writeFile(path.join(configDir, 'rules', 'one.md'), 'Body\n');
  const targets = buildTargets(config, { home, env: { CUSTOM_DIR: '/custom', SUB: 'nested' } });
  assert.deepEqual(
    targets.map((target) => target.path),
    ['/custom/AGENTS.md', path.join(home, 'cfg/nested/config.toml')],
  );
});

test('buildTargets reports missing rule sources', (t) => {
  const { config, home } = workspace(t, {
    rules: [{ id: 'missing', targets: ['~/.x/AGENTS.md'] }],
  });
  assert.throws(() => buildTargets(config, { home, env: {} }), /Rule source not found: .*missing\.md/);
});

test('buildTargets rejects duplicate marker pairs targeting the same file across rules', (t) => {
  const duplicate = workspace(t, {
    rules: [
      {
        id: 'first',
        startMarker: '<!-- same:start -->',
        endMarker: '<!-- same:end -->',
        targets: ['./shared.md'],
      },
      {
        id: 'second',
        startMarker: '<!-- same:start -->',
        endMarker: '<!-- same:end -->',
        targets: ['./shared.md'],
      },
    ],
  });
  writeFile(path.join(duplicate.configDir, 'rules', 'first.md'), 'First\n');
  writeFile(path.join(duplicate.configDir, 'rules', 'second.md'), 'Second\n');
  assert.throws(
    () => buildTargets(duplicate.config, { home: duplicate.home, env: {} }),
    /Duplicate marker pair/,
  );

  const differentFiles = workspace(t, {
    rules: [
      {
        id: 'first',
        startMarker: '<!-- same:start -->',
        endMarker: '<!-- same:end -->',
        targets: ['./a.md'],
      },
      {
        id: 'second',
        startMarker: '<!-- same:start -->',
        endMarker: '<!-- same:end -->',
        targets: ['./b.md'],
      },
    ],
  });
  writeFile(path.join(differentFiles.configDir, 'rules', 'first.md'), 'First\n');
  writeFile(path.join(differentFiles.configDir, 'rules', 'second.md'), 'Second\n');
  assert.equal(buildTargets(differentFiles.config, { home: differentFiles.home, env: {} }).length, 2);
});

test('buildTargets rejects duplicate MCP target paths and rule/MCP collisions', (t) => {
  const duplicateMcp = workspace(t, {
    mcp: {
      servers: { demo: { command: 'node' } },
      targets: [
        { type: 'opencode', path: '~/.config/opencode/opencode.json' },
        { type: 'cursor', path: '~/.config/opencode/opencode.json' },
      ],
    },
  });
  assert.throws(
    () => buildTargets(duplicateMcp.config, { home: duplicateMcp.home, env: {} }),
    /Duplicate mcp target path/,
  );

  const collision = workspace(t, {
    rules: [{ id: 'one', targets: ['~/.shared.json'] }],
    mcp: {
      servers: { demo: { command: 'node' } },
      targets: [{ type: 'claude-code', path: '~/.shared.json' }],
    },
  });
  writeFile(path.join(collision.configDir, 'rules', 'one.md'), 'Body\n');
  assert.throws(
    () => buildTargets(collision.config, { home: collision.home, env: {} }),
    /used by both rules and mcp/,
  );
});
