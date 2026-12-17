import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CODEX_MARKERS,
  codexManagedBlock,
  mcpServersEntry,
  opencodeEntry,
  parseTomlTableHeader,
  syncCodexConfig,
  syncMcpServersJson,
  syncOpencodeJson,
} from '../src/mcp.mjs';

const server = (overrides = {}) => ({
  name: 'demo',
  command: 'node',
  args: [],
  env: {},
  ...overrides,
});

const demoServer = server({ args: ['server.mjs', '--stdio'], env: { KEY: 'value' } });
const docsServer = server({ name: 'docs', command: 'npx', args: ['-y', 'docs-mcp'] });

// ---------------------------------------------------------------------------
// Entry shapes
// ---------------------------------------------------------------------------

test('opencodeEntry uses an argv array and omits empty environment', () => {
  assert.deepEqual(opencodeEntry(demoServer), {
    enabled: true,
    type: 'local',
    command: ['node', 'server.mjs', '--stdio'],
    environment: { KEY: 'value' },
  });
  assert.deepEqual(opencodeEntry(docsServer), {
    enabled: true,
    type: 'local',
    command: ['npx', '-y', 'docs-mcp'],
  });
});

test('mcpServersEntry omits empty args and env', () => {
  assert.deepEqual(mcpServersEntry(demoServer), {
    command: 'node',
    args: ['server.mjs', '--stdio'],
    env: { KEY: 'value' },
  });
  assert.deepEqual(mcpServersEntry(server({ command: 'bare' })), { command: 'bare' });
});

// ---------------------------------------------------------------------------
// OpenCode JSON
// ---------------------------------------------------------------------------

test('syncOpencodeJson creates a fresh config', () => {
  const result = syncOpencodeJson(null, [demoServer, docsServer]);
  assert.equal(result.changed, true);
  assert.equal(
    result.content,
    `${JSON.stringify(
      {
        mcp: {
          demo: {
            enabled: true,
            type: 'local',
            command: ['node', 'server.mjs', '--stdio'],
            environment: { KEY: 'value' },
          },
          docs: { enabled: true, type: 'local', command: ['npx', '-y', 'docs-mcp'] },
        },
      },
      null,
      2,
    )}\n`,
  );
  assert.equal(syncOpencodeJson(result.content, [demoServer, docsServer]).changed, false);
});

test('syncOpencodeJson treats a whitespace-only file as empty', () => {
  const result = syncOpencodeJson('  \n', [docsServer]);
  assert.equal(result.changed, true);
  assert.deepEqual(JSON.parse(result.content), {
    mcp: { docs: { enabled: true, type: 'local', command: ['npx', '-y', 'docs-mcp'] } },
  });
});

test('syncOpencodeJson inserts a new server textually and preserves existing formatting', () => {
  const before = [
    '{',
    '  "theme": "dark",',
    '  "mcp": {',
    '    "other": {',
    '      "enabled": true,',
    '      "type": "local",',
    '      "command": [',
    '        "other-server"',
    '      ]',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n');
  const result = syncOpencodeJson(before, [server({ command: 'node', args: ['serve'] })]);
  assert.equal(result.changed, true);
  assert.equal(
    result.content,
    [
      '{',
      '  "theme": "dark",',
      '  "mcp": {',
      '    "other": {',
      '      "enabled": true,',
      '      "type": "local",',
      '      "command": [',
      '        "other-server"',
      '      ]',
      '    },',
      '    "demo": {',
      '      "enabled": true,',
      '      "type": "local",',
      '      "command": [',
      '        "node",',
      '        "serve"',
      '      ]',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  assert.equal(syncOpencodeJson(result.content, [server({ command: 'node', args: ['serve'] })]).changed, false);
});

test('syncOpencodeJson inserts multiple new servers while keeping the original file intact', () => {
  const before = [
    '{',
    '\t"theme": "dark",',
    '\t"mcp": {',
    '\t\t"other": {',
    '\t\t\t"command": ["other"]',
    '\t\t}',
    '\t}',
    '}',
    '',
  ].join('\n');
  const result = syncOpencodeJson(before, [demoServer, docsServer]);
  assert.equal(result.changed, true);
  const parsed = JSON.parse(result.content);
  assert.deepEqual(parsed.theme, 'dark');
  assert.deepEqual(parsed.mcp.other, { command: ['other'] });
  assert.deepEqual(parsed.mcp.demo, opencodeEntry(demoServer));
  assert.deepEqual(parsed.mcp.docs, opencodeEntry(docsServer));
  assert.equal(result.content.includes('\t"theme": "dark",\n\t"mcp": {\n\t\t"other": {\n\t\t\t"command": ["other"]\n\t\t},\n'), true);
});

test('syncOpencodeJson leaves semantically identical configs untouched regardless of formatting', () => {
  const before = '{"mcp":{"demo":{"command":["node"],"type":"local","enabled":true}}}';
  const result = syncOpencodeJson(before, [server()]);
  assert.equal(result.changed, false);
  assert.equal(result.content, before);
});

test('syncOpencodeJson rewrites a stale entry while preserving the detected indent and other entries', () => {
  const before = [
    '{',
    '    "theme": "dark",',
    '    "mcp": {',
    '        "demo": {',
    '            "enabled": true,',
    '            "type": "local",',
    '            "command": ["old"]',
    '        },',
    '        "other": {',
    '            "enabled": true,',
    '            "type": "local",',
    '            "command": ["other"]',
    '        }',
    '    }',
    '}',
    '',
  ].join('\n');
  const result = syncOpencodeJson(before, [server({ args: ['new'] })]);
  assert.equal(result.changed, true);
  assert.match(result.content, /^    "theme": "dark",/m);
  const parsed = JSON.parse(result.content);
  assert.equal(parsed.theme, 'dark');
  assert.deepEqual(parsed.mcp.other, { enabled: true, type: 'local', command: ['other'] });
  assert.deepEqual(parsed.mcp.demo, opencodeEntry(server({ args: ['new'] })));
  assert.equal(result.content.endsWith('}\n'), true);
  assert.equal(syncOpencodeJson(result.content, [server({ args: ['new'] })]).changed, false);
});

test('syncOpencodeJson adds the mcp container when an existing config lacks it', () => {
  const before = '{\n  "theme": "dark",\n  "autoupdate": true\n}\n';
  const result = syncOpencodeJson(before, [docsServer]);
  assert.equal(result.changed, true);
  const parsed = JSON.parse(result.content);
  assert.equal(parsed.theme, 'dark');
  assert.equal(parsed.autoupdate, true);
  assert.deepEqual(parsed.mcp, { docs: opencodeEntry(docsServer) });
});

test('syncOpencodeJson reports invalid JSON and invalid container shapes', () => {
  assert.throws(() => syncOpencodeJson('{broken', [docsServer]), /invalid JSON/);
  assert.throws(() => syncOpencodeJson('[]', [docsServer]), /top-level JSON value is not an object/);
  assert.throws(() => syncOpencodeJson('{"mcp": null}', [docsServer]), /"mcp" key is not an object/);
  assert.throws(() => syncOpencodeJson('{"mcp": []}', [docsServer]), /"mcp" key is not an object/);
});

// ---------------------------------------------------------------------------
// Claude Code / Cursor JSON
// ---------------------------------------------------------------------------

test('syncMcpServersJson creates mcpServers entries in the shared JSON shape', () => {
  const result = syncMcpServersJson(null, [demoServer, server({ name: 'bare', command: 'bare' })]);
  assert.equal(result.changed, true);
  assert.deepEqual(JSON.parse(result.content), {
    mcpServers: {
      demo: { command: 'node', args: ['server.mjs', '--stdio'], env: { KEY: 'value' } },
      bare: { command: 'bare' },
    },
  });
  assert.equal(syncMcpServersJson(result.content, [demoServer, server({ name: 'bare', command: 'bare' })]).changed, false);
});

test('syncMcpServersJson preserves unrelated keys in an existing Claude Code config', () => {
  const before = [
    '{',
    '  "numStartups": 12,',
    '  "tipsHistory": {',
    '    "shift-tab": 3',
    '  },',
    '  "mcpServers": {',
    '    "user-server": {',
    '      "command": "user-mcp"',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n');
  const result = syncMcpServersJson(before, [docsServer]);
  assert.equal(result.changed, true);
  const parsed = JSON.parse(result.content);
  assert.equal(parsed.numStartups, 12);
  assert.deepEqual(parsed.tipsHistory, { 'shift-tab': 3 });
  assert.deepEqual(parsed.mcpServers['user-server'], { command: 'user-mcp' });
  assert.deepEqual(parsed.mcpServers.docs, { command: 'npx', args: ['-y', 'docs-mcp'] });
  assert.equal(result.content.startsWith(before.slice(0, before.indexOf('    }\n  }\n}') + 5)), true);
  assert.equal(result.content.includes('    "docs": {\n      "command": "npx",'), true);
});

test('syncMcpServersJson rewrites stale entries and validates the container', () => {
  const before = '{\n  "mcpServers": {\n    "docs": {\n      "command": "stale"\n    }\n  }\n}\n';
  const result = syncMcpServersJson(before, [docsServer]);
  assert.equal(result.changed, true);
  assert.deepEqual(JSON.parse(result.content).mcpServers.docs, { command: 'npx', args: ['-y', 'docs-mcp'] });
  assert.match(result.content, /^  "mcpServers": \{$/m);
  assert.throws(() => syncMcpServersJson('{"mcpServers": []}', [docsServer]), /"mcpServers" key is not an object/);
});

// ---------------------------------------------------------------------------
// Codex TOML
// ---------------------------------------------------------------------------

test('codexManagedBlock emits server and env tables inside marker comments', () => {
  assert.equal(
    codexManagedBlock([demoServer]),
    [
      '# sync-harnesses:mcp:start',
      '[mcp_servers.demo]',
      'command = "node"',
      'args = ["server.mjs", "--stdio"]',
      '',
      '[mcp_servers.demo.env]',
      'KEY = "value"',
      '# sync-harnesses:mcp:end',
    ].join('\n'),
  );
  assert.equal(
    codexManagedBlock([server({ name: 'bare', command: 'bare' })]),
    ['# sync-harnesses:mcp:start', '[mcp_servers.bare]', 'command = "bare"', '# sync-harnesses:mcp:end'].join('\n'),
  );
});

test('syncCodexConfig creates a fresh managed block', () => {
  const result = syncCodexConfig(null, [docsServer]);
  assert.equal(result.changed, true);
  assert.equal(result.content, `${codexManagedBlock([docsServer])}\n`);
  assert.equal(syncCodexConfig(result.content, [docsServer]).changed, false);
});

test('syncCodexConfig appends the managed block while preserving existing settings and servers', () => {
  const before = [
    '# Codex settings',
    'model = "o4-mini"',
    '',
    '[mcp_servers.other]',
    'command = "other"',
    'args = ["--x"]',
    '',
  ].join('\n');
  const block = codexManagedBlock([demoServer, docsServer]);
  const result = syncCodexConfig(before, [demoServer, docsServer]);
  assert.equal(result.changed, true);
  assert.equal(result.content, `${before}\n${block}\n`);
  assert.equal(syncCodexConfig(result.content, [demoServer, docsServer]).changed, false);
  assert.equal(syncCodexConfig(result.content, [demoServer, docsServer]).content, result.content);
});

test('syncCodexConfig replaces an existing managed block and preserves content before and after it', () => {
  const before = [
    '# top',
    'model = "o4"',
    '',
    CODEX_MARKERS.start,
    '[mcp_servers.demo]',
    'command = "old"',
    CODEX_MARKERS.end,
    '',
    '[profiles.fast]',
    'model = "x"',
    '',
  ].join('\n');
  const result = syncCodexConfig(before, [demoServer]);
  assert.equal(result.changed, true);
  assert.equal(result.content, ['# top', 'model = "o4"', '', codexManagedBlock([demoServer]), '', '[profiles.fast]', 'model = "x"', ''].join('\n'));
  assert.equal(syncCodexConfig(result.content, [demoServer]).changed, false);
});

test('syncCodexConfig refuses to duplicate unmanaged tables for managed server names', () => {
  const target = [server({ name: 'demo', command: 'node' })];
  assert.throws(() => syncCodexConfig('[mcp_servers.demo]\ncommand = "old"\n', target), /outside the managed block/);
  assert.throws(() => syncCodexConfig('[mcp_servers."demo"]\ncommand = "old"\n', target), /outside the managed block/);
  assert.throws(() => syncCodexConfig('[mcp_servers.demo.env]\nKEY = "x"\n', target), /outside the managed block/);
});

test('syncCodexConfig checks for unmanaged conflicts even when a managed block exists', () => {
  const target = [server({ name: 'demo', command: 'node' })];
  const managed = codexManagedBlock(target);
  assert.throws(
    () => syncCodexConfig(`[mcp_servers.demo]\ncommand = "old"\n\n${managed}\n`, target),
    /outside the managed block/,
  );
  assert.throws(
    () => syncCodexConfig(`${managed}\n\n[mcp_servers.demo.env]\nKEY = "x"\n`, target),
    /outside the managed block/,
  );
});

test('syncCodexConfig detects unmanaged mcp_servers.<name> dotted keys', () => {
  const target = [server({ name: 'demo', command: 'node' })];
  assert.throws(
    () => syncCodexConfig('mcp_servers.demo.command = "old"\n', target),
    /outside the managed block/,
  );
  assert.throws(
    () => syncCodexConfig('mcp_servers."demo".env.KEY = "x"\n', target),
    /outside the managed block/,
  );
  assert.throws(
    () => syncCodexConfig(`mcp_servers.demo.args = ["--x"]\n\n${codexManagedBlock(target)}\n`, target),
    /outside the managed block/,
  );

  // Unrelated dotted keys and keys inside the managed block are allowed.
  const before = `mcp_servers.other.command = "other"\n\n${codexManagedBlock(target)}\n`;
  const result = syncCodexConfig(before, target);
  assert.equal(result.changed, false);
  assert.equal(result.content, before);
});

test('syncCodexConfig rejects malformed managed markers', () => {
  assert.throws(
    () => syncCodexConfig(`${CODEX_MARKERS.start}\n[mcp_servers.demo]\ncommand = "old"\n`, [docsServer]),
    /Malformed markers/,
  );
});

test('syncCodexConfig escapes strings and quotes unsafe table/env keys', () => {
  const weird = server({
    name: 'my.server',
    command: 'C:\\tools\\node.exe',
    args: ['line1\nline2 "quoted"'],
    env: { 'my-key': 'ok', 'my key': 'v' },
  });
  const block = codexManagedBlock([weird]);
  assert.equal(
    block,
    [
      '# sync-harnesses:mcp:start',
      '[mcp_servers."my.server"]',
      String.raw`command = "C:\\tools\\node.exe"`,
      String.raw`args = ["line1\nline2 \"quoted\""]`,
      '',
      '[mcp_servers."my.server".env]',
      'my-key = "ok"',
      '"my key" = "v"',
      '# sync-harnesses:mcp:end',
    ].join('\n'),
  );
});

test('parseTomlTableHeader parses dotted, quoted, and literal keys', () => {
  assert.deepEqual(parseTomlTableHeader('[mcp_servers.demo]'), ['mcp_servers', 'demo']);
  assert.deepEqual(parseTomlTableHeader('  [mcp_servers."my-server"] # comment'), ['mcp_servers', 'my-server']);
  assert.deepEqual(parseTomlTableHeader("[ mcp_servers . 'lit.name' . env ]"), ['mcp_servers', 'lit.name', 'env']);
  assert.deepEqual(parseTomlTableHeader(String.raw`[mcp_servers."a\"b".env]`), ['mcp_servers', 'a"b', 'env']);
  assert.equal(parseTomlTableHeader('command = "x"'), null);
  assert.equal(parseTomlTableHeader('[[array_of_tables]]'), null);
  assert.equal(parseTomlTableHeader('[]'), null);
  assert.equal(parseTomlTableHeader('[a.]'), null);
  assert.equal(parseTomlTableHeader('[a b]'), null);
  assert.equal(parseTomlTableHeader('[unterminated'), null);
});
