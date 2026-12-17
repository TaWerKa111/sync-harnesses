import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

// Deep structural equality for JSON-like values (objects, arrays, primitives).
export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (typeof a === 'object') {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    return ak.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Write a file atomically by creating a temp file in the target directory and
// renaming it into place. Existing file modes are preserved; new files use
// newFileMode when provided (otherwise the process default mode / umask).
export function writeFileAtomic(filePath, content, { newFileMode } = {}) {
  const dir = path.dirname(filePath);
  let existingMode = null;
  try {
    existingMode = fs.statSync(filePath).mode & 0o777;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const mode = existingMode ?? newFileMode ?? 0o666;
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  );
  let fd;
  try {
    fd = fs.openSync(tmpPath, 'wx', mode);
    fs.writeFileSync(fd, content, 'utf8');
    if (existingMode !== null || newFileMode === 0o600) fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore cleanup errors
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
}

export function readIfExists(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

// Expand ${VAR} references when the variable is defined; leave unknown
// references untouched so users can see what was not expanded.
export function expandEnv(value, env = process.env) {
  if (typeof value !== 'string') return value;
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) => {
    if (Object.prototype.hasOwnProperty.call(env, name) && env[name] !== undefined) {
      return env[name];
    }
    return match;
  });
}

export function expandHome(p, home) {
  if (!home || typeof p !== 'string') return p;
  if (p === '~') return home;
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(home, p.slice(2));
  return p;
}

export function expandUserPath(p, { home, env = process.env } = {}) {
  return expandHome(expandEnv(p, env), home);
}

// Resolve a path from config or CLI: expands ${VAR} and leading ~, then
// resolves relative paths against baseDir (config directory or cwd).
export function resolveUserPath(p, { home, env = process.env, baseDir } = {}) {
  const expanded = expandUserPath(p, { home, env });
  if (path.isAbsolute(expanded)) return path.resolve(expanded);
  return path.resolve(baseDir ?? process.cwd(), expanded);
}

export function tomlString(value) {
  let out = '"';
  for (const ch of String(value)) {
    switch (ch) {
      case '\\':
        out += '\\\\';
        break;
      case '"':
        out += '\\"';
        break;
      case '\n':
        out += '\\n';
        break;
      case '\r':
        out += '\\r';
        break;
      case '\t':
        out += '\\t';
        break;
      default: {
        const code = ch.codePointAt(0);
        if (code < 0x20 || code === 0x7f) {
          out += `\\u${code.toString(16).padStart(4, '0')}`;
        } else {
          out += ch;
        }
      }
    }
  }
  return `${out}"`;
}

// Bare TOML key when safe, quoted otherwise.
export function tomlKey(key) {
  if (/^[A-Za-z0-9_-]+$/.test(key)) return key;
  return tomlString(key);
}
