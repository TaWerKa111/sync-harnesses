import fs from 'node:fs';

export function defaultMarkers(id) {
  return {
    start: `<!-- sync-harnesses:${id}:start -->`,
    end: `<!-- sync-harnesses:${id}:end -->`,
  };
}

// Extract the marked block from a rule source, or wrap the whole source in
// the configured markers when the source is plain markdown.
export function extractRuleBlock(text, { start, end, sourcePath = 'rule source' }) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const s = normalized.indexOf(start);
  const e = normalized.indexOf(end);
  if (s !== -1 || e !== -1) {
    if (s === -1 || e === -1 || e < s) {
      throw new Error(`Malformed markers in rule source: ${sourcePath}`);
    }
    const secondStart = normalized.indexOf(start, s + start.length);
    if (secondStart !== -1) {
      throw new Error(`Duplicate start marker in rule source: ${sourcePath}`);
    }
    return normalized.slice(s, e + end.length).replace(/\s+$/, '');
  }
  const body = normalized.trim();
  if (body === '') throw new Error(`Rule source is empty: ${sourcePath}`);
  return `${start}\n${body}\n${end}`;
}

export function loadRuleBlock(rule, sourcePath) {
  let text;
  try {
    text = fs.readFileSync(sourcePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`Rule source not found: ${sourcePath}`);
    throw err;
  }
  return extractRuleBlock(text, { start: rule.start, end: rule.end, sourcePath });
}

function validateMarkerStructure(text, start, end) {
  let pos = 0;
  let openStart = -1;
  let blockCount = 0;
  while (pos <= text.length) {
    const s = text.indexOf(start, pos);
    const e = text.indexOf(end, pos);
    if (s === -1 && e === -1) break;
    if (s !== -1 && (e === -1 || s < e)) {
      if (openStart !== -1) {
        throw new Error(`Malformed markers for ${start} (nested start marker)`);
      }
      openStart = s;
      pos = s + start.length;
    } else {
      if (openStart === -1) {
        throw new Error(`Malformed markers for ${start} (start/end mismatch)`);
      }
      blockCount++;
      openStart = -1;
      pos = e + end.length;
    }
  }
  if (openStart !== -1) {
    if (blockCount > 0) throw new Error(`Malformed duplicate markers for ${start}`);
    throw new Error(`Malformed markers for ${start} (start/end mismatch)`);
  }
}

// Replace a marker block in place, or append it separated by a blank line.
// All content outside the markers is preserved byte-for-byte.
export function upsertBlock(text, { start, end, block }) {
  validateMarkerStructure(text, start, end);
  const s = text.indexOf(start);
  const e = text.indexOf(end);
  if (s !== -1 || e !== -1) {
    if (s === -1 || e === -1 || e < s) {
      throw new Error(`Malformed markers for ${start} (start/end mismatch)`);
    }
    let out = text.slice(0, s) + block + text.slice(e + end.length);
    // Drop duplicate marker blocks after the first one.
    let dupStart = out.indexOf(start, s + block.length);
    while (dupStart !== -1) {
      const dupEnd = out.indexOf(end, dupStart);
      if (dupEnd === -1) {
        throw new Error(`Malformed duplicate markers for ${start}`);
      }
      let removeStart = dupStart;
      const removeEnd = dupEnd + end.length;
      // Also remove one immediately preceding blank-line separator if present.
      if (out.slice(dupStart - 2, dupStart) === '\n\n') removeStart = dupStart - 2;
      out = out.slice(0, removeStart) + out.slice(removeEnd);
      dupStart = out.indexOf(start, removeStart);
    }
    return out;
  }
  if (text === '') return `${block}\n`;
  const base = text.replace(/\n+$/, '');
  return `${base}\n\n${block}\n`;
}

// Sync one or more rule blocks into a single markdown file.
export function syncRuleBlocks(current, blocks) {
  const before = current ?? '';
  let out = before;
  for (const block of blocks) out = upsertBlock(out, block);
  if (!out.endsWith('\n')) out += '\n';
  return { content: out, changed: current !== out };
}
