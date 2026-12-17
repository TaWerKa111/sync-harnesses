import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, makeTmpDir, readFile, runCli, writeFile } from './helpers.mjs';
import { starterConfig } from '../src/config.mjs';

function simpleProject(t, { ruleTargets = ['~/.config/test/AGENTS.md'], rulesDir = './rules', source } = {}) {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const dir = path.join(root, 'project');
  const ruleBody = source ?? '# Demo rule\n';
  writeFile(path.join(dir, 'rules', 'demo.md'), ruleBody);
  const configPath = path.join(dir, 'sync-harnesses.config.json');
  const config = {
    rulesDir,
    rules: [{ id: 'demo', targets: ruleTargets }],
  };
  writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
  return { root, home, dir, configPath, config };
}

test('--help and -h print usage and exit 0 without reading a config', (t) => {
  const dir = makeTmpDir(t);
  for (const flag of ['--help', '-h']) {
    const result = runCli([flag], { home: dir, cwd: dir });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^sync-harnesses — /);
    for (const token of [
      '--check',
      '--apply',
      '--init',
      '--config',
      '--rules-dir',
      'SYNC_HARNESSES_CONFIG',
      'SYNC_HARNESSES_RULES_DIR',
      'Exit codes',
    ]) {
      assert.equal(result.stdout.includes(token), true, `help is missing ${token}`);
    }
  }
});

test('usage errors exit 2 with a clear message', (t) => {
  const dir = makeTmpDir(t);
  const cases = [
    [['--bogus'], /Unknown argument: --bogus/],
    [['--check', '--apply'], /Conflicting flags: --check and --apply/],
    [['--apply', '--check'], /Conflicting flags: --apply and --check/],
    [['--init', '--check'], /Conflicting flags: --init and --check/],
    [['--config'], /Missing value for --config/],
    [['--config='], /Missing value for --config/],
    [['--rules-dir'], /Missing value for --rules-dir/],
    [['--rules-dir='], /Missing value for --rules-dir/],
    [['--init', '--rules-dir', 'rules'], /--rules-dir cannot be used with --init/],
  ];
  for (const [args, expected] of cases) {
    const result = runCli(args, { home: dir, cwd: dir });
    assert.equal(result.status, 2, `args: ${args.join(' ')}`);
    assert.match(result.stderr, expected);
    assert.equal(result.stdout, '');
  }
});

test('flag-like values for --config and --rules-dir are rejected with exit 2', (t) => {
  const { root, home, configPath } = simpleProject(t);
  const target = path.join(home, '.config/test/AGENTS.md');
  const cases = [
    ['--rules-dir', '--check', '--config', configPath],
    ['--rules-dir=--check', '--config', configPath],
    ['--config', '--check', '--rules-dir', 'project/rules'],
    ['--config=--apply', '--rules-dir', 'project/rules'],
  ];
  for (const args of cases) {
    const result = runCli(args, { home, cwd: root });
    assert.equal(result.status, 2, `args: ${args.join(' ')}`);
    assert.match(result.stderr, /Invalid value for --(config|rules-dir)/);
    assert.equal(result.stdout, '');
    assert.equal(fs.existsSync(target), false, 'flag-like value must not run --apply');
  }
});

test('missing, invalid, and non-syncable configs exit 2', (t) => {
  const dir = makeTmpDir(t);

  const missing = runCli(['--check', '--config', 'missing.json'], { home: dir, cwd: dir });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /Config not found: .*missing\.json/);
  assert.match(missing.stderr, /--init/);

  const defaultMissing = runCli(['--check'], { home: dir, cwd: dir });
  assert.equal(defaultMissing.status, 2);
  assert.match(defaultMissing.stderr, /Config not found: .*\.config[\\/]sync-harnesses[\\/]config\.json/);

  writeFile(path.join(dir, 'broken.json'), '{not json');
  const broken = runCli(['--check', '--config', 'broken.json'], { home: dir, cwd: dir });
  assert.equal(broken.status, 2);
  assert.match(broken.stderr, /Invalid JSON in config/);

  writeFile(path.join(dir, 'unknown.json'), JSON.stringify({ rules: [{ id: 'a', targets: ['~/.x'], bogus: 1 }] }));
  const unknown = runCli(['--check', '--config', 'unknown.json'], { home: dir, cwd: dir });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown key "bogus"/);

  writeFile(path.join(dir, 'empty.json'), '{}');
  const empty = runCli(['--check', '--config', 'empty.json'], { home: dir, cwd: dir });
  assert.equal(empty.status, 2);
  assert.match(empty.stderr, /nothing to sync/);
});

test('a missing rule source exits 2 before touching any target', (t) => {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  writeFile(path.join(root, 'config.json'), JSON.stringify({ rules: [{ id: 'gone', targets: ['~/.x/AGENTS.md'] }] }));
  for (const mode of ['--check', '--apply']) {
    const result = runCli([mode, '--config', 'config.json'], { home, cwd: root });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Rule source not found: .*gone\.md/);
    assert.equal(fs.existsSync(path.join(home, '.x/AGENTS.md')), false);
  }
});

test('config discovery uses SYNC_HARNESSES_CONFIG and --config overrides it', (t) => {
  const { root, home, configPath } = simpleProject(t);
  const target = path.join(home, '.config/test/AGENTS.md');
  const relativeConfig = 'project/sync-harnesses.config.json';

  const fromEnv = runCli(['--check'], { home, cwd: root, config: configPath });
  assert.equal(fromEnv.status, 1, fromEnv.stderr);
  assert.equal(fromEnv.stdout.includes(`CHANGED ${target}\n`), true);
  assert.equal(fromEnv.stdout.includes('SUMMARY: 1 out of sync, 0 in sync\n'), true);

  const override = runCli(['--check', '--config', relativeConfig], {
    home,
    cwd: root,
    env: { SYNC_HARNESSES_CONFIG: path.join(root, 'missing.json') },
  });
  assert.equal(override.status, 1, override.stderr);
  assert.equal(override.stdout.includes(`CHANGED ${target}\n`), true);

  const equalsForm = runCli(['--check', `--config=${relativeConfig}`], { home, cwd: root });
  assert.equal(equalsForm.status, 1, equalsForm.stderr);
  assert.equal(equalsForm.stdout.includes(`CHANGED ${target}\n`), true);
});

test('--rules-dir and SYNC_HARNESSES_RULES_DIR override a broken rulesDir', (t) => {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const dir = path.join(root, 'project');
  writeFile(path.join(dir, 'rules', 'demo.md'), '# Demo rule\n');
  const configPath = path.join(dir, 'config.json');
  writeFile(
    configPath,
    JSON.stringify({ rulesDir: './does-not-exist', rules: [{ id: 'demo', targets: ['~/.config/test/AGENTS.md'] }] }),
  );

  const failing = runCli(['--check', '--config', configPath], { home, cwd: root });
  assert.equal(failing.status, 2);
  assert.match(failing.stderr, /Rule source not found/);

  const viaFlag = runCli(['--check', '--config', configPath, '--rules-dir', 'project/rules'], { home, cwd: root });
  assert.equal(viaFlag.status, 1, viaFlag.stderr);
  assert.equal(viaFlag.stdout.includes('SUMMARY: 1 out of sync, 0 in sync\n'), true);

  const viaEquals = runCli(['--check', `--config=${configPath}`, '--rules-dir=project/rules'], { home, cwd: root });
  assert.equal(viaEquals.status, 1, viaEquals.stderr);
  assert.equal(viaEquals.stdout.includes('SUMMARY: 1 out of sync, 0 in sync\n'), true);

  const viaEnv = runCli(['--check', '--config', configPath], {
    home,
    cwd: root,
    env: { SYNC_HARNESSES_RULES_DIR: 'project/rules' },
  });
  assert.equal(viaEnv.status, 1, viaEnv.stderr);
  assert.equal(viaEnv.stdout.includes('SUMMARY: 1 out of sync, 0 in sync\n'), true);
});

test('--apply is the default mode', (t) => {
  const { root, home, configPath } = simpleProject(t);
  const target = path.join(home, '.config/test/AGENTS.md');
  const result = runCli(['--config', 'project/sync-harnesses.config.json'], { home, cwd: root });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.includes(`UPDATED ${target}\n`), true);
  assert.equal(result.stdout.includes('SUMMARY: 1 updated, 0 unchanged\n'), true);
  assert.equal(readFile(target), '<!-- sync-harnesses:demo:start -->\n# Demo rule\n<!-- sync-harnesses:demo:end -->\n');

  const clean = runCli(['--check', '--config', configPath], { home, cwd: root });
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stdout.includes('SUMMARY: 0 out of sync, 1 in sync\n'), true);
});

test('--init creates a starter config at the default path and refuses to overwrite it', (t) => {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const configPath = path.join(home, '.config/sync-harnesses/config.json');
  const rulePath = path.join(home, '.config/sync-harnesses/rules/team-guidelines.md');

  const init = runCli(['--init'], { home, cwd: root });
  assert.equal(init.status, 0, init.stderr);
  assert.equal(init.stderr, '');
  assert.equal(init.stdout.includes(`Created config: ${configPath}\n`), true);
  assert.equal(init.stdout.includes(`Created example rule: ${rulePath}\n`), true);
  assert.deepEqual(JSON.parse(readFile(configPath)), starterConfig());
  assert.match(readFile(rulePath), /^# Team guidelines\n/);

  const configBefore = readFile(configPath);
  const again = runCli(['--init'], { home, cwd: root });
  assert.equal(again.status, 2);
  assert.match(again.stderr, /Refusing to overwrite existing config/);
  assert.equal(readFile(configPath), configBefore);

  // The starter config is usable end-to-end with default config discovery.
  const check1 = runCli(['--check'], { home, cwd: root });
  assert.equal(check1.status, 1, check1.stderr);
  assert.equal(check1.stdout.includes('SUMMARY: 7 out of sync, 0 in sync\n'), true);

  const apply = runCli(['--apply'], { home, cwd: root });
  assert.equal(apply.status, 0, apply.stderr);
  assert.equal(apply.stdout.includes('SUMMARY: 7 updated, 0 unchanged\n'), true);
  assert.equal(fs.existsSync(path.join(home, '.cursor/rules/team-guidelines.mdc')), false);
  assert.equal(readFile(path.join(home, '.claude/CLAUDE.md')).includes('sync-harnesses:team-guidelines:start'), true);

  const check2 = runCli(['--check'], { home, cwd: root });
  assert.equal(check2.status, 0, check2.stderr);
  assert.equal(check2.stdout.includes('SUMMARY: 0 out of sync, 7 in sync\n'), true);
});

test('--init --config writes the config and rule under the given path', (t) => {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const result = runCli(['--init', '--config', 'custom/nested/my-config.json'], { home, cwd: root });
  assert.equal(result.status, 0, result.stderr);
  // Relative config paths resolve against the child process cwd, which can be
  // a realpath (for example /private/var on macOS).
  const realRoot = fs.realpathSync(root);
  const configPath = path.join(realRoot, 'custom/nested/my-config.json');
  const rulePath = path.join(realRoot, 'custom/nested/rules/team-guidelines.md');
  assert.equal(result.stdout.includes(`Created config: ${configPath}\n`), true);
  assert.equal(result.stdout.includes(`Created example rule: ${rulePath}\n`), true);
  assert.deepEqual(JSON.parse(readFile(configPath)), starterConfig());
  assert.equal(fs.existsSync(rulePath), true);
});

test('malformed markers in a target report per-target errors and leave the file untouched', (t) => {
  const { root, home, configPath } = simpleProject(t);
  const target = path.join(home, '.config/test/AGENTS.md');
  const broken = '# Top\n\n<!-- sync-harnesses:demo:start -->\nstale without end\n';
  writeFile(target, broken);

  const check = runCli(['--check', '--config', configPath], { home, cwd: root });
  assert.equal(check.status, 1);
  assert.match(check.stderr, /ERROR   .*AGENTS\.md: Malformed markers/);
  assert.equal(check.stdout.includes('CHANGED '), false);
  assert.equal(check.stdout.includes('SUMMARY: 1 error(s), 0 target(s) out of sync, 0 in sync\n'), true);
  assert.equal(readFile(target), broken);

  const apply = runCli(['--apply', '--config', configPath], { home, cwd: root });
  assert.equal(apply.status, 1);
  assert.match(apply.stdout, /ERROR   .*AGENTS\.md: Malformed markers/);
  assert.equal(apply.stdout.includes('SUMMARY: 0 updated, 0 unchanged, 1 error(s)\n'), true);
  assert.equal(readFile(target), broken);
});

test('optional rule targets are skipped until their parent directory exists', (t) => {
  const ruleTarget = path.join('~', '.gemini/config/rules/demo.md');
  const { root, home, configPath } = simpleProject(t, { ruleTargets: [{ path: ruleTarget, optional: true }] });
  const target = path.join(home, '.gemini/config/rules/demo.md');

  const skipped = runCli(['--check', '--config', configPath], { home, cwd: root });
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(skipped.stdout.includes('SUMMARY: 0 out of sync, 0 in sync\n'), true);
  const skippedApply = runCli(['--apply', '--config', configPath], { home, cwd: root });
  assert.equal(skippedApply.status, 0, skippedApply.stderr);
  assert.equal(skippedApply.stdout.includes('SUMMARY: 0 updated, 0 unchanged\n'), true);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.existsSync(path.join(home, '.gemini')), false);

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const nowActive = runCli(['--check', '--config', configPath], { home, cwd: root });
  assert.equal(nowActive.status, 1, nowActive.stderr);
  assert.equal(nowActive.stdout.includes(`CHANGED ${target}\n`), true);
  assert.equal(nowActive.stdout.includes('SUMMARY: 1 out of sync, 0 in sync\n'), true);

  const applied = runCli(['--apply', '--config', configPath], { home, cwd: root });
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(readFile(target), '<!-- sync-harnesses:demo:start -->\n# Demo rule\n<!-- sync-harnesses:demo:end -->\n');
  assert.equal(runCli(['--check', '--config', configPath], { home, cwd: root }).status, 0);
});

test('optional MCP targets are skipped until their parent directory exists', (t) => {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const configPath = path.join(root, 'config.json');
  writeFile(
    configPath,
    JSON.stringify({
      mcp: {
        servers: { demo: { command: 'node' } },
        targets: [{ type: 'cursor', path: '~/.cursor/mcp.json', optional: true }],
      },
    }),
  );
  const target = path.join(home, '.cursor/mcp.json');

  const skipped = runCli(['--check', '--config', configPath], { home, cwd: root });
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(skipped.stdout.includes('SUMMARY: 0 out of sync, 0 in sync\n'), true);
  assert.equal(fs.existsSync(target), false);

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const active = runCli(['--check', '--config', configPath], { home, cwd: root });
  assert.equal(active.status, 1, active.stderr);
  assert.equal(active.stdout.includes(`CHANGED ${target}\n`), true);
  const applied = runCli(['--apply', '--config', configPath], { home, cwd: root });
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(JSON.parse(readFile(target)), { mcpServers: { demo: { command: 'node' } } });
  assert.equal(runCli(['--check', '--config', configPath], { home, cwd: root }).status, 0);
});

test('--apply writes atomically and creates new MCP config files with mode 0600', (t) => {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const configPath = path.join(root, 'config.json');
  writeFile(path.join(root, 'rules', 'demo.md'), '# Demo rule\n');
  writeFile(
    configPath,
    JSON.stringify({
      rules: [{ id: 'demo', targets: ['~/.config/test/AGENTS.md'] }],
      mcp: {
        servers: { demo: { command: 'node', env: { SECRET: 'value' } } },
        targets: [
          { type: 'cursor', path: '~/.cursor/mcp.json' },
          { type: 'claude-code', path: '~/.claude.json' },
        ],
      },
    }),
  );
  const cursorPath = path.join(home, '.cursor/mcp.json');
  const claudePath = path.join(home, '.claude.json');
  const rulePath = path.join(home, '.config/test/AGENTS.md');
  writeFile(claudePath, '{"unrelated":true}\n');
  fs.chmodSync(claudePath, 0o640);

  const result = runCli(['--apply', '--config', configPath], { home, cwd: root });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFile(cursorPath)), {
    mcpServers: { demo: { command: 'node', env: { SECRET: 'value' } } },
  });
  assert.equal(fs.statSync(cursorPath).mode & 0o777, 0o600);
  assert.equal(fs.statSync(claudePath).mode & 0o777, 0o640);
  assert.equal(readFile(rulePath).includes('<!-- sync-harnesses:demo:start -->'), true);

  // Atomic rename leaves no temp files behind in target directories.
  assert.deepEqual(fs.readdirSync(path.join(home, '.cursor')), ['mcp.json']);
  assert.deepEqual(fs.readdirSync(path.join(home, '.config/test')), ['AGENTS.md']);
});

test('the shipped examples config syncs rules and MCP configs end-to-end under a temp HOME', (t) => {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const configRel = 'examples/sync-harnesses.config.json';

  const check1 = runCli(['--check', '--config', configRel], { home, cwd: REPO_ROOT });
  assert.equal(check1.status, 1, check1.stderr);
  assert.equal(check1.stderr, '');
  assert.equal(check1.stdout.includes('SUMMARY: 8 out of sync, 0 in sync\n'), true);
  for (const relative of [
    '.claude/CLAUDE.md',
    '.codex/AGENTS.md',
    '.config/opencode/AGENTS.md',
    '.cursor/rules/mcp-usage.mdc',
    '.config/opencode/opencode.json',
    '.codex/config.toml',
    '.claude.json',
    '.cursor/mcp.json',
  ]) {
    assert.equal(check1.stdout.includes(`CHANGED ${path.join(home, relative)}\n`), true, `missing ${relative}`);
  }
  assert.equal(fs.existsSync(path.join(home, '.gemini/GEMINI.md')), false);

  const apply = runCli(['--apply', '--config', configRel], { home, cwd: REPO_ROOT });
  assert.equal(apply.status, 0, apply.stderr);
  assert.equal(apply.stdout.includes('SUMMARY: 8 updated, 0 unchanged\n'), true);

  const claude = readFile(path.join(home, '.claude/CLAUDE.md'));
  assert.equal(claude.includes('<!-- sync-harnesses:team-conventions:start -->'), true);
  assert.equal(claude.includes('# Team conventions'), true);
  const cursorRule = readFile(path.join(home, '.cursor/rules/mcp-usage.mdc'));
  assert.equal(cursorRule.includes('<!-- sync-harnesses:mcp-usage:start -->'), true);
  assert.equal(cursorRule.includes('# MCP usage'), true);
  const opencode = JSON.parse(readFile(path.join(home, '.config/opencode/opencode.json')));
  assert.deepEqual(opencode.mcp.filesystem.command, [
    'npx',
    '-y',
    '@modelcontextprotocol/server-filesystem',
    '/path/to/your/project',
  ]);
  assert.deepEqual(opencode.mcp['local-db'].environment, { DB_URL: 'postgres://localhost:5432/app' });
  const toml = readFile(path.join(home, '.codex/config.toml'));
  assert.equal(toml.includes('[mcp_servers.filesystem]'), true);
  assert.equal(toml.includes('[mcp_servers.local-db.env]'), true);
  const claudeJson = JSON.parse(readFile(path.join(home, '.claude.json')));
  assert.deepEqual(Object.keys(claudeJson.mcpServers), ['filesystem', 'local-db']);

  const check2 = runCli(['--check', '--config', configRel], { home, cwd: REPO_ROOT });
  assert.equal(check2.status, 0, check2.stderr);
  assert.equal(check2.stdout.includes('SUMMARY: 0 out of sync, 8 in sync\n'), true);
});
