import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './helpers.mjs';
import { loadConfig } from '../src/config.mjs';

test('package metadata declares a zero-dependency Node >= 20 ESM CLI', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'sync-harnesses');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.engines.node, '>=20');
  assert.deepEqual(pkg.bin, { 'sync-harnesses': './bin/sync-harnesses.mjs' });
  assert.equal(pkg.scripts.test, 'node --test');
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);

  const binPath = path.join(REPO_ROOT, 'bin', 'sync-harnesses.mjs');
  assert.equal(fs.existsSync(binPath), true);
  assert.notEqual(fs.statSync(binPath).mode & 0o111, 0, 'bin script must be executable');
  assert.match(fs.readFileSync(binPath, 'utf8'), /^#!\/usr\/bin\/env node\n/);
});

test('repository includes MIT license, gitignore, CI workflow, and README', () => {
  const license = fs.readFileSync(path.join(REPO_ROOT, 'LICENSE'), 'utf8');
  assert.match(license, /^MIT License\n/);
  assert.match(license, /Copyright \(c\) 2026 sync-harnesses contributors/);

  const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
  assert.equal(gitignore.includes('node_modules/'), true);

  const ci = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.equal(ci.includes('branches: [main]'), true);
  assert.equal(ci.includes('node-version: [20, 22]'), true);
  assert.equal(ci.includes('npm test'), true);

  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  for (const token of ['--check', '--apply', '--init', '--config', '--rules-dir', 'SYNC_HARNESSES_CONFIG', 'Examples', 'License']) {
    assert.equal(readme.includes(token), true, `README is missing ${token}`);
  }
});

test('repository files contain no absolute user home directory paths', () => {
  const homeDirPattern = /\/(Users|home)\//;
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(REPO_ROOT);

  assert.equal(files.length > 10, true);
  for (const file of files) {
    const relative = path.relative(REPO_ROOT, file);
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(homeDirPattern.test(text), false, `found absolute home path in ${relative}`);
  }
});

test('shipped examples load as valid configuration and rule sources are markdown', () => {
  const configPath = path.join(REPO_ROOT, 'examples', 'sync-harnesses.config.json');
  const config = loadConfig(configPath);
  assert.equal(config.rulesDir, './rules');
  assert.equal(config.rules.length, 2);
  assert.equal(config.mcp.servers.length, 2);
  assert.equal(Array.isArray(config.mcp.targets), true);
  for (const rule of config.rules) {
    const source = path.join(config.configDir, config.rulesDir, rule.source);
    assert.equal(fs.existsSync(source), true, `missing example rule ${rule.source}`);
    assert.equal(fs.readFileSync(source, 'utf8').trim().length > 0, true);
  }
});
