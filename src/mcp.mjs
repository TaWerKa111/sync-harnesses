import { deepEqual, tomlKey, tomlString } from './util.mjs';
import { detectIndent, insertIntoObject } from './json-edit.mjs';
import { upsertBlock } from './rules.mjs';

export const MCP_TARGET_TYPES = ['opencode', 'codex', 'claude-code', 'cursor'];
export const CODEX_MARKERS = {
  start: '# sync-harnesses:mcp:start',
  end: '# sync-harnesses:mcp:end',
};
const FRESH_INDENT = '  ';

// ---------------------------------------------------------------------------
// Entry shapes per target type
// ---------------------------------------------------------------------------

// OpenCode: top-level "mcp" map, local entries use an argv array.
export function opencodeEntry(server) {
  const entry = {
    enabled: true,
    type: 'local',
    command: [server.command, ...server.args],
  };
  if (Object.keys(server.env).length > 0) entry.environment = { ...server.env };
  return entry;
}

// Claude Code (~/.claude.json, .mcp.json) and Cursor (~/.cursor/mcp.json):
// top-level "mcpServers" map with { command, args, env }.
export function mcpServersEntry(server) {
  const entry = { command: server.command };
  if (server.args.length > 0) entry.args = [...server.args];
  if (Object.keys(server.env).length > 0) entry.env = { ...server.env };
  return entry;
}

// ---------------------------------------------------------------------------
// JSON container targets (opencode, claude-code, cursor)
// ---------------------------------------------------------------------------

function freshContainerJson(containerKey, entries) {
  const root = { [containerKey]: {} };
  for (const { key, value } of entries) root[containerKey][key] = value;
  return `${JSON.stringify(root, null, FRESH_INDENT)}\n`;
}

function syncContainerJson(current, containerKey, entries) {
  let obj = null;
  if (current != null && current.trim() !== '') {
    try {
      obj = JSON.parse(current);
    } catch (err) {
      throw new Error(`invalid JSON: ${err.message}`);
    }
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('top-level JSON value is not an object');
    }
    const container = obj[containerKey];
    if (container !== undefined && (container === null || typeof container !== 'object' || Array.isArray(container))) {
      throw new Error(`"${containerKey}" key is not an object`);
    }
  }

  if (obj === null) {
    return { content: freshContainerJson(containerKey, entries), changed: true };
  }

  const container = obj[containerKey];
  const currentEntries = container ?? {};
  let identical = true;
  const missing = [];
  for (const { key, value } of entries) {
    const has = Object.prototype.hasOwnProperty.call(currentEntries, key);
    if (!has) {
      identical = false;
      missing.push({ key, value });
    } else if (!deepEqual(currentEntries[key], value)) {
      identical = false;
    }
  }
  if (identical) return { content: current, changed: false };

  // All managed keys are new and the container exists: insert textually so
  // every existing byte of formatting stays intact.
  if (missing.length === entries.length && container !== undefined) {
    const unit = detectIndent(current);
    let out = current;
    let ok = true;
    for (const { key, value } of entries) {
      const next = insertIntoObject(out, containerKey, key, value, unit);
      if (next == null) {
        ok = false;
        break;
      }
      out = next;
    }
    if (ok) return { content: out, changed: out !== current };
  }

  // Fallback: rewrite JSON preserving every other key/value, with formatting
  // inferred from the existing file.
  const nextObj = { ...obj, [containerKey]: { ...(container ?? {}) } };
  for (const { key, value } of entries) nextObj[containerKey][key] = value;
  const unit = detectIndent(current);
  let out = JSON.stringify(nextObj, null, unit);
  if (!out.endsWith('\n')) out += '\n';
  return { content: out, changed: out !== current };
}

export function syncOpencodeJson(current, servers) {
  const entries = servers.map((server) => ({ key: server.name, value: opencodeEntry(server) }));
  return syncContainerJson(current, 'mcp', entries);
}

export function syncMcpServersJson(current, servers) {
  const entries = servers.map((server) => ({ key: server.name, value: mcpServersEntry(server) }));
  return syncContainerJson(current, 'mcpServers', entries);
}

// ---------------------------------------------------------------------------
// Codex TOML target (managed block inside config.toml)
// ---------------------------------------------------------------------------

export function codexManagedBlock(servers) {
  const tables = [];
  for (const server of servers) {
    const lines = [`[mcp_servers.${tomlKey(server.name)}]`, `command = ${tomlString(server.command)}`];
    if (server.args.length > 0) {
      lines.push(`args = [${server.args.map(tomlString).join(', ')}]`);
    }
    tables.push(lines.join('\n'));
    const envKeys = Object.keys(server.env);
    if (envKeys.length > 0) {
      const envLines = envKeys.map((key) => `${tomlKey(key)} = ${tomlString(server.env[key])}`);
      tables.push([`[mcp_servers.${tomlKey(server.name)}.env]`, ...envLines].join('\n'));
    }
  }
  return [CODEX_MARKERS.start, tables.join('\n\n'), CODEX_MARKERS.end].join('\n');
}

function parseTomlKeySegments(inner) {
  if (inner === '') return null;
  const segments = [];
  let i = 0;
  while (i < inner.length) {
    while (i < inner.length && (inner[i] === ' ' || inner[i] === '\t')) i++;
    if (i >= inner.length) return null;
    if (inner[i] === '"') {
      let j = i + 1;
      let raw = '"';
      let closed = false;
      while (j < inner.length) {
        if (inner[j] === '\\') {
          raw += inner.slice(j, j + 2);
          j += 2;
          continue;
        }
        raw += inner[j];
        if (inner[j] === '"') {
          j++;
          closed = true;
          break;
        }
        j++;
      }
      if (!closed) return null;
      try {
        segments.push(JSON.parse(raw));
      } catch {
        return null;
      }
      i = j;
    } else if (inner[i] === "'") {
      const j = inner.indexOf("'", i + 1);
      if (j === -1) return null;
      segments.push(inner.slice(i + 1, j));
      i = j + 1;
    } else {
      let j = i;
      while (j < inner.length && inner[j] !== '.' && inner[j] !== ' ' && inner[j] !== '\t') j++;
      segments.push(inner.slice(i, j));
      i = j;
    }
    while (i < inner.length && (inner[i] === ' ' || inner[i] === '\t')) i++;
    if (i < inner.length) {
      if (inner[i] !== '.') return null;
      i++;
      if (i >= inner.length) return null;
    }
  }
  return segments;
}

// Parse a single-line TOML table header into its dotted key segments.
// Returns null for non-header lines or headers we cannot parse safely.
export function parseTomlTableHeader(line) {
  const match = /^\s*\[(?!\[)(.*?)\]\s*(?:#.*)?$/.exec(line);
  if (!match) return null;
  return parseTomlKeySegments(match[1].trim());
}

// Parse the dotted key at the start of a TOML key/value assignment line.
// Returns null for non-assignment lines or keys we cannot parse safely.
export function parseTomlKeyAssignment(line) {
  const trimmed = line.trimStart();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  let inBasic = false;
  let inLiteral = false;
  let eq = -1;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inBasic) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '"') inBasic = false;
    } else if (inLiteral) {
      if (ch === "'") inLiteral = false;
    } else if (ch === '"') {
      inBasic = true;
    } else if (ch === "'") {
      inLiteral = true;
    } else if (ch === '=') {
      eq = i;
      break;
    } else if (ch === '#') {
      return null;
    }
  }
  if (eq === -1) return null;
  return parseTomlKeySegments(trimmed.slice(0, eq).trim());
}

function stripManagedBlocks(text) {
  let out = '';
  let pos = 0;
  while (pos <= text.length) {
    const s = text.indexOf(CODEX_MARKERS.start, pos);
    if (s === -1) {
      out += text.slice(pos);
      break;
    }
    const e = text.indexOf(CODEX_MARKERS.end, s + CODEX_MARKERS.start.length);
    if (e === -1) {
      out += text.slice(pos);
      break;
    }
    out += text.slice(pos, s);
    pos = e + CODEX_MARKERS.end.length;
  }
  return out;
}

function assertNoUnmanagedCodexConflicts(outsideText, names) {
  for (const line of outsideText.split(/\r?\n/)) {
    let segments = parseTomlTableHeader(line);
    if (segments === null) segments = parseTomlKeyAssignment(line);
    if (segments && segments.length >= 2 && segments[0] === 'mcp_servers' && names.has(segments[1])) {
      throw new Error(
        `existing mcp_servers.${segments[1]} configuration is outside the managed block; ` +
          `move it inside "${CODEX_MARKERS.start}" ... "${CODEX_MARKERS.end}" or remove it`,
      );
    }
  }
}

export function syncCodexConfig(current, servers) {
  const before = current ?? '';
  const block = codexManagedBlock(servers);
  // Validate markers first (upsertBlock throws on malformed marker structure).
  const out = upsertBlock(before, { start: CODEX_MARKERS.start, end: CODEX_MARKERS.end, block });
  if (before !== '') {
    const names = new Set(servers.map((server) => server.name));
    assertNoUnmanagedCodexConflicts(stripManagedBlocks(before), names);
  }
  const content = out.endsWith('\n') ? out : `${out}\n`;
  return { content, changed: current !== content };
}
