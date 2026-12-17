import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, makeTmpDir, readFile, writeFile } from './helpers.mjs';
import {
  initConfig,
  loadConfig,
  resolveConfigPath,
  starterConfig,
  validateConfig,
} from '../src/config.mjs';

const minimalRule = (overrides = {}) => ({ id: 'alpha', targets: ['~/.config/test/AGENTS.md'], ...overrides });

test('validateConfig normalizes rule defaults and target shorthand', () => {
  const config = validateConfig({ rules: [minimalRule()] }, '/tmp/config.json');
  assert.equal(config.rulesDir, './rules');
  assert.equal(config.rules.length, 1);
  const rule = config.rules[0];
  assert.equal(rule.source, 'alpha.md');
  assert.equal(rule.start, '<!-- sync-harnesses:alpha:start -->');
  assert.equal(rule.end, '<!-- sync-harnesses:alpha:end -->');
  assert.deepEqual(rule.targets, [{ path: '~/.config/test/AGENTS.md', optional: false }]);
  assert.deepEqual(config.mcp, { servers: [], targets: [] });
});

test('validateConfig accepts custom markers and per-target optional flags', () => {
  const config = validateConfig({
    rulesDir: 'my-rules',
    rules: [
      minimalRule({
        source: 'custom.md',
        startMarker: '<!-- custom:start -->',
        endMarker: '<!-- custom:end -->',
        targets: ['~/.a/AGENTS.md', { path: '~/.b/rules/alpha.md', optional: true }],
      }),
    ],
  });
  assert.equal(config.rulesDir, 'my-rules');
  assert.equal(config.rules[0].source, 'custom.md');
  assert.equal(config.rules[0].start, '<!-- custom:start -->');
  assert.equal(config.rules[0].end, '<!-- custom:end -->');
  assert.deepEqual(config.rules[0].targets, [
    { path: '~/.a/AGENTS.md', optional: false },
    { path: '~/.b/rules/alpha.md', optional: true },
  ]);
});

test('validateConfig rejects invalid rule definitions', () => {
  assert.throws(() => validateConfig({}), /nothing to sync/);
  assert.throws(() => validateConfig({ rules: [] }), /nothing to sync/);
  assert.throws(() => validateConfig({ rules: 'nope' }), /rules must be an array/);
  assert.throws(() => validateConfig({ rules: [minimalRule({ id: 'bad id' })] }), /rules\[0\]\.id/);
  assert.throws(() => validateConfig({ rules: [minimalRule(), minimalRule()] }), /Duplicate rule id: alpha/);
  assert.throws(() => validateConfig({ rules: [minimalRule({ source: '' })] }), /source must be a non-empty string/);
  assert.throws(
    () => validateConfig({ rules: [minimalRule({ startMarker: '<!-- s -->' })] }),
    /must be provided together/,
  );
  assert.throws(
    () => validateConfig({ rules: [minimalRule({ startMarker: 'same', endMarker: 'same' })] }),
    /must differ/,
  );
  assert.throws(
    () => validateConfig({ rules: [minimalRule({ startMarker: 'abc', endMarker: 'abcd' })] }),
    /must not contain each other/,
  );
  assert.throws(() => validateConfig({ rules: [minimalRule({ targets: [] })] }), /targets must be a non-empty array/);
  assert.throws(() => validateConfig({ rules: [minimalRule({ targets: [''] })] }), /non-empty string/);
  assert.throws(
    () => validateConfig({ rules: [minimalRule({ targets: [{ path: '~/.x', optional: 'yes' }] })] }),
    /optional must be a boolean/,
  );
  assert.throws(
    () => validateConfig({ rules: [minimalRule({ targets: [{ optional: true }] })] }),
    /\.path must be a non-empty string/,
  );
  assert.throws(() => validateConfig({ rules: [minimalRule({ extra: true })] }), /Unknown key "extra"/);
  assert.throws(() => validateConfig({ rules: [minimalRule()], bogus: 1 }), /Unknown key "bogus" in config/);
  assert.throws(
    () => validateConfig({ rules: [minimalRule({ targets: [{ path: '~/.x', mode: 'split' }] })] }),
    /Unknown key "mode"/,
  );
  assert.throws(() => validateConfig({ rulesDir: '' , rules: [minimalRule()] }), /rulesDir must be a non-empty string/);
});

test('validateConfig rejects non-object and null config values', () => {
  assert.throws(() => validateConfig(null), /must be a JSON object/);
  assert.throws(() => validateConfig([]), /must be a JSON object/);
  assert.throws(() => validateConfig('x'), /must be a JSON object/);
});

test('validateConfig normalizes MCP servers with args and env defaults', () => {
  const config = validateConfig({
    mcp: {
      servers: {
        demo: { command: 'node' },
        full: { command: 'npx', args: ['-y', 'pkg'], env: { KEY: 'value' } },
      },
      targets: [
        { type: 'opencode', path: '~/.config/opencode/opencode.json' },
        { type: 'codex', path: '~/.codex/config.toml' },
        { type: 'claude-code', path: '~/.claude.json' },
        { type: 'cursor', path: '~/.cursor/mcp.json', optional: true },
      ],
    },
  });
  assert.deepEqual(config.mcp.servers, [
    { name: 'demo', command: 'node', args: [], env: {} },
    { name: 'full', command: 'npx', args: ['-y', 'pkg'], env: { KEY: 'value' } },
  ]);
  assert.deepEqual(config.mcp.targets[3], { type: 'cursor', path: '~/.cursor/mcp.json', optional: true });
});

test('validateConfig rejects invalid MCP definitions', () => {
  const goodServer = { command: 'node' };
  const goodTarget = [{ type: 'opencode', path: '~/.config/opencode/opencode.json' }];
  assert.throws(() => validateConfig({ mcp: [] }), /mcp must be an object/);
  assert.throws(() => validateConfig({ mcp: { servers: null } }), /mcp\.servers must be an object/);
  assert.throws(
    () => validateConfig({ mcp: { servers: { a: goodServer }, targets: [] } }),
    /mcp\.targets must be a non-empty array/,
  );
  assert.throws(() => validateConfig({ mcp: { servers: { a: goodServer } } }), /mcp\.targets is missing/);
  assert.throws(() => validateConfig({ mcp: { servers: {}, targets: goodTarget } }), /mcp\.servers is empty/);
  assert.throws(() => validateConfig({ mcp: { servers: { a: {} }, targets: goodTarget } }), /command must be a non-empty string/);
  assert.throws(
    () => validateConfig({ mcp: { servers: { a: { command: 'x', args: 'nope' } }, targets: goodTarget } }),
    /args must be an array of strings/,
  );
  assert.throws(
    () => validateConfig({ mcp: { servers: { a: { command: 'x', env: { K: 1 } } }, targets: goodTarget } }),
    /env\.K must be a string/,
  );
  assert.throws(
    () => validateConfig({ mcp: { servers: { a: { command: 'x', extra: 1 } }, targets: goodTarget } }),
    /Unknown key "extra"/,
  );
  assert.throws(
    () => validateConfig({ mcp: { servers: { a: goodServer }, targets: [{ type: 'unknown', path: '~/.x' }] } }),
    /type must be one of/,
  );
  assert.throws(
    () => validateConfig({ mcp: { servers: { a: goodServer }, targets: [{ type: 'codex' }] } }),
    /path must be a non-empty string/,
  );
  assert.throws(
    () =>
      validateConfig({
        mcp: { servers: { a: goodServer }, targets: [{ type: 'codex', path: '~/.x', optional: 1 }] },
      }),
    /optional must be a boolean/,
  );
  assert.throws(
    () => validateConfig({ mcp: { servers: { a: goodServer }, targets: [{ type: 'codex', path: '~/.x', mode: 'y' }] } }),
    /Unknown key "mode"/,
  );
});

test('loadConfig reports missing files and invalid JSON clearly', (t) => {
  const dir = makeTmpDir(t);
  const missing = path.join(dir, 'missing.json');
  assert.throws(
    () => loadConfig(missing),
    (err) => err.message.includes('Config not found') && err.message.includes('--init'),
  );
  const broken = writeFile(path.join(dir, 'broken.json'), '{not json');
  assert.throws(() => loadConfig(broken), /Invalid JSON in config .*broken\.json/);
});

test('loadConfig resolves configDir from the config path and loads the shipped example', () => {
  const configPath = path.join(REPO_ROOT, 'examples', 'sync-harnesses.config.json');
  const config = loadConfig(configPath);
  assert.equal(config.configDir, path.dirname(configPath));
  assert.equal(config.rulesDir, './rules');
  assert.deepEqual(config.rules.map((rule) => rule.id), ['team-conventions', 'mcp-usage']);
  assert.deepEqual(config.mcp.servers.map((server) => server.name), ['filesystem', 'local-db']);
  assert.deepEqual(config.mcp.targets.map((target) => target.type), ['opencode', 'codex', 'claude-code', 'cursor']);
});

test('resolveConfigPath follows --config, then SYNC_HARNESSES_CONFIG, then the default', () => {
  const home = '/opt/tester';
  const cwd = '/work';
  assert.equal(
    resolveConfigPath({ configArg: null, env: {}, cwd, home }),
    path.join(home, '.config', 'sync-harnesses', 'config.json'),
  );
  assert.equal(
    resolveConfigPath({ configArg: null, env: { SYNC_HARNESSES_CONFIG: 'env/config.json' }, cwd, home }),
    path.resolve(cwd, 'env/config.json'),
  );
  assert.equal(
    resolveConfigPath({ configArg: null, env: { SYNC_HARNESSES_CONFIG: '   ' }, cwd, home }),
    path.join(home, '.config', 'sync-harnesses', 'config.json'),
  );
  assert.equal(
    resolveConfigPath({
      configArg: 'cli.json',
      env: { SYNC_HARNESSES_CONFIG: 'env.json' },
      cwd,
      home,
    }),
    path.resolve(cwd, 'cli.json'),
  );
  assert.equal(
    resolveConfigPath({ configArg: '~/${SUB}/config.json', env: { SUB: 'sub' }, cwd, home }),
    path.join(home, 'sub', 'config.json'),
  );
});

test('initConfig creates a starter config and example rule without overwriting', (t) => {
  const dir = makeTmpDir(t);
  const configPath = path.join(dir, 'nested', 'sync-harnesses.config.json');
  const first = initConfig(configPath);
  assert.equal(first.configPath, configPath);
  assert.equal(first.createdRule, true);
  assert.equal(fs.existsSync(first.rulePath), true);
  assert.equal(first.rulePath, path.join(dir, 'nested', 'rules', 'team-guidelines.md'));

  const written = JSON.parse(readFile(configPath));
  assert.deepEqual(written, starterConfig());
  assert.match(readFile(first.rulePath), /^# Team guidelines\n/);

  const configBefore = readFile(configPath);
  assert.throws(() => initConfig(configPath), /Refusing to overwrite existing config/);
  assert.equal(readFile(configPath), configBefore);
});

test('initConfig keeps an existing rule file when creating the config', (t) => {
  const dir = makeTmpDir(t);
  const configPath = path.join(dir, 'config.json');
  const existingRule = writeFile(path.join(dir, 'rules', 'team-guidelines.md'), '# My own rules\n');
  const result = initConfig(configPath);
  assert.equal(result.createdRule, false);
  assert.equal(readFile(existingRule), '# My own rules\n');
  assert.equal(fs.existsSync(configPath), true);
});
