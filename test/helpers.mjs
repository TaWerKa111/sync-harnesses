import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BIN = path.join(REPO_ROOT, 'bin', 'sync-harnesses.mjs');

export function makeTmpDir(t, prefix = 'sync-harnesses-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

export function readFile(file) {
  return fs.readFileSync(file, 'utf8');
}

export function runCli(args, { home, config, cwd, env = {} } = {}) {
  const childEnv = { ...process.env };
  delete childEnv.SYNC_HARNESSES_CONFIG;
  delete childEnv.SYNC_HARNESSES_RULES_DIR;
  if (home !== undefined) childEnv.HOME = home;
  Object.assign(childEnv, env);
  if (config !== undefined) childEnv.SYNC_HARNESSES_CONFIG = config;
  const result = spawnSync(process.execPath, [BIN, ...args], {
    cwd: cwd ?? REPO_ROOT,
    env: childEnv,
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, signal: result.signal };
}

// Recursively snapshot regular file contents under dir as { relativePath: text }.
export function snapshotTree(dir) {
  const out = {};
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out[path.relative(dir, full)] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return out;
}

export function countLines(text, predicate) {
  return text.split('\n').filter(predicate).length;
}
