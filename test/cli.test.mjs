import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { countLines, makeTmpDir, readFile, runCli, snapshotTree, writeFile } from './helpers.mjs';

const TEAM_BLOCK = [
  '<!-- sync-harnesses:team:start -->',
  '# Team rules',
  '',
  '- Be kind.',
  '<!-- sync-harnesses:team:end -->',
].join('\n');

const MCP_BLOCK = ['<!-- custom:start -->', '# MCP rules', '- Prefer docs.', '<!-- custom:end -->'].join('\n');

const CODEX_MCP_BLOCK = [
  '# sync-harnesses:mcp:start',
  '[mcp_servers.demo]',
  'command = "node"',
  'args = ["server.mjs", "--stdio"]',
  '',
  '[mcp_servers.demo.env]',
  'DEMO_TOKEN = "not-a-real-token"',
  '',
  '[mcp_servers.docs]',
  'command = "npx"',
  'args = ["-y", "docs-mcp"]',
  '# sync-harnesses:mcp:end',
].join('\n');

const OPENCODE_DEMO = {
  enabled: true,
  type: 'local',
  command: ['node', 'server.mjs', '--stdio'],
  environment: { DEMO_TOKEN: 'not-a-real-token' },
};
const OPENCODE_DOCS = { enabled: true, type: 'local', command: ['npx', '-y', 'docs-mcp'] };

function setupWorkspace(t) {
  const root = makeTmpDir(t);
  const home = path.join(root, 'home');
  const configDir = path.join(root, 'config');
  const configPath = path.join(configDir, 'sync-harnesses.config.json');

  writeFile(path.join(configDir, 'rules', 'team.md'), '# Team rules\n\n- Be kind.\n');
  writeFile(
    path.join(configDir, 'rules', 'mcp.md'),
    '<!-- custom:start -->\n# MCP rules\n- Prefer docs.\n<!-- custom:end -->\n',
  );
  const config = {
    rulesDir: './rules',
    rules: [
      {
        id: 'team',
        targets: [
          '~/.claude/CLAUDE.md',
          '~/.codex/AGENTS.md',
          { path: '~/.cursor/rules/team.mdc', optional: true },
        ],
      },
      {
        id: 'mcp',
        startMarker: '<!-- custom:start -->',
        endMarker: '<!-- custom:end -->',
        targets: ['~/.codex/AGENTS.md', '~/.config/opencode/AGENTS.md'],
      },
    ],
    mcp: {
      servers: {
        demo: {
          command: 'node',
          args: ['server.mjs', '--stdio'],
          env: { DEMO_TOKEN: 'not-a-real-token' },
        },
        docs: { command: 'npx', args: ['-y', 'docs-mcp'] },
      },
      targets: [
        { type: 'opencode', path: '~/.config/opencode/opencode.json' },
        { type: 'codex', path: '~/.codex/config.toml' },
        { type: 'claude-code', path: '~/.claude.json' },
        { type: 'cursor', path: '~/.cursor/mcp.json' },
      ],
    },
  };
  writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);

  const initial = {
    claude: '# Personal Claude notes\n\nKeep this paragraph.\n\n- custom bullet\n',
    codex: '# My codex notes\n\nKeep me too.\n',
    opencode: [
      '{',
      '    "theme": "solarized",',
      '    "mcp": {',
      '        "existing": {',
      '            "enabled": true,',
      '            "type": "local",',
      '            "command": ["existing-server", "--serve"]',
      '        }',
      '    }',
      '}',
      '',
    ].join('\n'),
    toml: [
      '# Codex settings',
      'model = "o4-mini"',
      '',
      '[mcp_servers.other]',
      'command = "other"',
      'args = ["--x"]',
      '',
    ].join('\n'),
    claudeJson: [
      '{',
      '  "numStartups": 7,',
      '  "mcpServers": {',
      '    "user-server": {',
      '      "command": "user-mcp"',
      '    }',
      '  },',
      '  "tipsHistory": {',
      '    "shift-tab": 2',
      '  }',
      '}',
      '',
    ].join('\n'),
    settings: '{"unrelated":true}\n',
  };

  writeFile(path.join(home, '.claude/CLAUDE.md'), initial.claude);
  writeFile(path.join(home, '.codex/AGENTS.md'), initial.codex);
  writeFile(path.join(home, '.config/opencode/opencode.json'), initial.opencode);
  writeFile(path.join(home, '.codex/config.toml'), initial.toml);
  writeFile(path.join(home, '.claude.json'), initial.claudeJson);
  writeFile(path.join(home, '.claude/settings.json'), initial.settings);

  const paths = {
    claude: path.join(home, '.claude/CLAUDE.md'),
    codexAgents: path.join(home, '.codex/AGENTS.md'),
    opencodeAgents: path.join(home, '.config/opencode/AGENTS.md'),
    cursorRule: path.join(home, '.cursor/rules/team.mdc'),
    opencodeJson: path.join(home, '.config/opencode/opencode.json'),
    codexToml: path.join(home, '.codex/config.toml'),
    claudeJson: path.join(home, '.claude.json'),
    cursorMcp: path.join(home, '.cursor/mcp.json'),
    settings: path.join(home, '.claude/settings.json'),
  };

  return { root, home, configDir, configPath, configArg: 'config/sync-harnesses.config.json', initial, paths };
}

test('--check reports all drift without writing, --apply converges, and a second --check is clean', (t) => {
  const ws = setupWorkspace(t);
  const { home, root, configArg, initial, paths } = ws;
  const cli = (args) => runCli([...args, '--config', configArg], { home, cwd: root });
  const beforeTree = snapshotTree(home);

  // 1. --check detects drift, prints status + unified diffs, exits 1, and writes nothing.
  const check1 = cli(['--check']);
  assert.equal(check1.status, 1, check1.stderr);
  assert.equal(check1.stderr, '');
  assert.equal(countLines(check1.stdout, (line) => line.startsWith('CHANGED ')), 7);
  for (const target of [
    paths.claude,
    paths.codexAgents,
    paths.opencodeAgents,
    paths.opencodeJson,
    paths.codexToml,
    paths.claudeJson,
    paths.cursorMcp,
  ]) {
    assert.equal(check1.stdout.includes(`CHANGED ${target}\n`), true, `missing CHANGED for ${target}`);
  }
  assert.equal(check1.stdout.includes('OK      '), false);
  assert.equal(check1.stdout.includes(`--- ${paths.claude} (current)\n+++ ${paths.claude} (expected)\n`), true);
  assert.equal(check1.stdout.includes('--- /dev/null\n+++ ' + paths.opencodeAgents + ' (expected)\n'), true);
  assert.equal(check1.stdout.includes('@@ '), true);
  assert.equal(check1.stdout.includes('SUMMARY: 7 out of sync, 0 in sync\n'), true);
  assert.deepEqual(snapshotTree(home), beforeTree, '--check must not modify any file');

  // 2. --apply writes all targets and exits 0.
  const apply1 = cli(['--apply']);
  assert.equal(apply1.status, 0, apply1.stderr);
  assert.equal(apply1.stderr, '');
  assert.equal(countLines(apply1.stdout, (line) => line.startsWith('UPDATED ')), 7);
  // Shared rule/MCP target is reported once, not once per rule.
  assert.equal(
    countLines(apply1.stdout, (line) => line === `UPDATED ${paths.codexAgents}`),
    1,
  );
  assert.equal(apply1.stdout.includes('SUMMARY: 7 updated, 0 unchanged\n'), true);

  // 3. Files contain managed blocks while preserving all existing content.
  assert.equal(readFile(paths.claude), `${initial.claude}\n${TEAM_BLOCK}\n`);
  assert.equal(readFile(paths.codexAgents), `${initial.codex}\n${TEAM_BLOCK}\n\n${MCP_BLOCK}\n`);
  assert.equal(readFile(paths.opencodeAgents), `${MCP_BLOCK}\n`);
  assert.equal(fs.existsSync(paths.cursorRule), false, 'optional cursor rule must be skipped');
  assert.equal(fs.existsSync(path.dirname(paths.cursorRule)), false);

  // OpenCode JSON: existing formatting, keys, and other servers preserved.
  const opencodeText = readFile(paths.opencodeJson);
  assert.equal(opencodeText.startsWith(initial.opencode.slice(0, initial.opencode.indexOf('        }\n    }'))), true);
  assert.equal(opencodeText.includes('    "theme": "solarized",\n    "mcp": {\n        "existing": {\n'), true);
  const opencode = JSON.parse(opencodeText);
  assert.equal(opencode.theme, 'solarized');
  assert.deepEqual(opencode.mcp.existing, { enabled: true, type: 'local', command: ['existing-server', '--serve'] });
  assert.deepEqual(opencode.mcp.demo, OPENCODE_DEMO);
  assert.deepEqual(opencode.mcp.docs, OPENCODE_DOCS);
  assert.equal(opencodeText.endsWith('}\n'), true);

  // Codex TOML: existing settings and servers preserved, managed block appended.
  assert.equal(readFile(paths.codexToml), `${initial.toml}\n${CODEX_MCP_BLOCK}\n`);

  // Claude Code JSON: unrelated keys and servers preserved.
  const claudeJsonText = readFile(paths.claudeJson);
  assert.equal(claudeJsonText.startsWith('{\n  "numStartups": 7,\n  "mcpServers": {\n    "user-server": {\n      "command": "user-mcp"\n    },\n'), true);
  const claudeJson = JSON.parse(claudeJsonText);
  assert.equal(claudeJson.numStartups, 7);
  assert.deepEqual(claudeJson.tipsHistory, { 'shift-tab': 2 });
  assert.deepEqual(claudeJson.mcpServers['user-server'], { command: 'user-mcp' });
  assert.deepEqual(claudeJson.mcpServers.demo, {
    command: 'node',
    args: ['server.mjs', '--stdio'],
    env: { DEMO_TOKEN: 'not-a-real-token' },
  });
  assert.deepEqual(claudeJson.mcpServers.docs, { command: 'npx', args: ['-y', 'docs-mcp'] });

  // Cursor MCP: created fresh.
  assert.deepEqual(JSON.parse(readFile(paths.cursorMcp)), {
    mcpServers: {
      demo: { command: 'node', args: ['server.mjs', '--stdio'], env: { DEMO_TOKEN: 'not-a-real-token' } },
      docs: { command: 'npx', args: ['-y', 'docs-mcp'] },
    },
  });

  // Unrelated files are untouched.
  assert.equal(readFile(paths.settings), initial.settings);

  // 4. Second --check exits 0 with no diffs; second --apply changes nothing.
  const afterApplyTree = snapshotTree(home);
  const check2 = cli(['--check']);
  assert.equal(check2.status, 0, check2.stderr);
  assert.equal(check2.stderr, '');
  assert.equal(countLines(check2.stdout, (line) => line.startsWith('OK      ')), 7);
  assert.equal(check2.stdout.includes('CHANGED '), false);
  assert.equal(check2.stdout.includes('@@'), false);
  assert.equal(check2.stdout.includes('SUMMARY: 0 out of sync, 7 in sync\n'), true);

  const apply2 = cli(['--apply']);
  assert.equal(apply2.status, 0, apply2.stderr);
  assert.equal(countLines(apply2.stdout, (line) => line.startsWith('UNCHANGED ')), 7);
  assert.equal(apply2.stdout.includes('SUMMARY: 0 updated, 7 unchanged\n'), true);
  assert.deepEqual(snapshotTree(home), afterApplyTree, 'second --apply must be a byte-for-byte no-op');
});

test('drift inside markers is detected and repaired while outside content stays', (t) => {
  const ws = setupWorkspace(t);
  const { home, root, configArg, initial, paths } = ws;
  const cli = (args) => runCli([...args, '--config', configArg], { home, cwd: root });

  assert.equal(cli(['--apply']).status, 0);
  const syncedClaude = readFile(paths.claude);

  // User appends content after the managed block: not drift, and it is preserved.
  const withUserTail = `${syncedClaude}\nUser note added later.\n`;
  fs.writeFileSync(paths.claude, withUserTail, 'utf8');
  const clean = cli(['--check']);
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.equal(clean.stdout.includes('SUMMARY: 0 out of sync, 7 in sync\n'), true);
  const noop = cli(['--apply']);
  assert.equal(noop.status, 0);
  assert.equal(noop.stdout.includes('SUMMARY: 0 updated, 7 unchanged\n'), true);
  assert.equal(readFile(paths.claude), withUserTail);

  // Editing inside the managed markers is drift: --check exits 1 with a unified diff.
  fs.writeFileSync(paths.claude, withUserTail.replace('- Be kind.', '- Be rude.'), 'utf8');
  const drift = cli(['--check']);
  assert.equal(drift.status, 1, drift.stderr);
  assert.equal(drift.stderr, '');
  assert.equal(drift.stdout.includes(`CHANGED ${paths.claude}\n`), true);
  assert.equal(drift.stdout.includes('-- Be rude.'), true);
  assert.equal(drift.stdout.includes('+- Be kind.'), true);
  assert.equal(drift.stdout.includes('@@ '), true);
  assert.equal(drift.stdout.includes('SUMMARY: 1 out of sync, 6 in sync\n'), true);
  assert.equal(drift.stdout.includes('OK      '), true);
  assert.equal(readFile(paths.claude).includes('- Be rude.'), true, '--check must not repair files');

  const repair = cli(['--apply']);
  assert.equal(repair.status, 0, repair.stderr);
  assert.equal(repair.stdout.includes(`UPDATED ${paths.claude}\n`), true);
  assert.equal(repair.stdout.includes('SUMMARY: 1 updated, 6 unchanged\n'), true);
  assert.equal(readFile(paths.claude), withUserTail);
  assert.equal(readFile(paths.claude).includes('User note added later.'), true);

  const cleanAgain = cli(['--check']);
  assert.equal(cleanAgain.status, 0, cleanAgain.stdout + cleanAgain.stderr);
  assert.equal(cleanAgain.stdout.includes('SUMMARY: 0 out of sync, 7 in sync\n'), true);

  // Unrelated keys in a managed JSON file never count as drift.
  fs.writeFileSync(paths.opencodeJson, readFile(paths.opencodeJson).replace('"solarized"', '"light"'), 'utf8');
  const jsonClean = cli(['--check']);
  assert.equal(jsonClean.status, 0, jsonClean.stdout + jsonClean.stderr);
  assert.equal(readFile(paths.opencodeJson).includes('"theme": "light"'), true);
  assert.equal(cli(['--apply']).status, 0);
  assert.equal(readFile(paths.opencodeJson).includes('"theme": "light"'), true);

  // Deleting the managed blocks re-appends them while keeping the original notes.
  fs.writeFileSync(paths.codexAgents, initial.codex, 'utf8');
  const missing = cli(['--check']);
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout.includes(`CHANGED ${paths.codexAgents}\n`), true);
  assert.equal(missing.stdout.includes('SUMMARY: 1 out of sync, 6 in sync\n'), true);
  const reapply = cli(['--apply']);
  assert.equal(reapply.status, 0, reapply.stderr);
  assert.equal(readFile(paths.codexAgents), `${initial.codex}\n${TEAM_BLOCK}\n\n${MCP_BLOCK}\n`);
  assert.equal(cli(['--check']).status, 0);
});

test('duplicate managed blocks in a rule target are collapsed on apply', (t) => {
  const ws = setupWorkspace(t);
  const { home, root, configArg, initial, paths } = ws;
  const cli = (args) => runCli([...args, '--config', configArg], { home, cwd: root });

  const duplicated = `${initial.codex}\n${TEAM_BLOCK}\n\n${TEAM_BLOCK}\n\nUser footer\n`;
  fs.writeFileSync(paths.codexAgents, duplicated, 'utf8');

  const drift = cli(['--check']);
  assert.equal(drift.status, 1);
  assert.equal(drift.stdout.includes(`CHANGED ${paths.codexAgents}\n`), true);

  const apply = cli(['--apply']);
  assert.equal(apply.status, 0, apply.stderr);
  const content = readFile(paths.codexAgents);
  assert.equal(content.split('<!-- sync-harnesses:team:start -->').length - 1, 1);
  assert.equal(content, `${initial.codex}\n${TEAM_BLOCK}\n\nUser footer\n\n${MCP_BLOCK}\n`);
  assert.equal(cli(['--check']).status, 0);
});
