// Minimal, formatting-preserving JSON edits for top-level objects.
// Falls back to callers rewriting JSON when the shape is unusual.

export function detectIndent(text) {
  if (typeof text !== 'string') return '  ';
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const match = /^([ \t]+)"/.exec(lines[i]);
    if (match) return match[1];
  }
  return '  ';
}

// Find the opening brace of a top-level object property's value, or -1.
export function findTopLevelObjectOpen(text, key) {
  let depth = 0;
  let i = 0;
  let pendingKey = null;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      let str = '';
      while (j < text.length) {
        const c = text[j];
        if (c === '\\') {
          str += text.slice(j, j + 2);
          j += 2;
          continue;
        }
        if (c === '"') break;
        str += c;
        j++;
      }
      let k = j + 1;
      while (k < text.length && /\s/.test(text[k])) k++;
      if (depth === 1 && text[k] === ':') {
        try {
          pendingKey = JSON.parse(`"${str}"`);
        } catch {
          pendingKey = str;
        }
      }
      i = j + 1;
      continue;
    }
    if (ch === '{' || ch === '[') {
      if (depth === 1 && ch === '{' && pendingKey === key) return i;
      depth++;
      i++;
      continue;
    }
    if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 1) pendingKey = null;
      i++;
      continue;
    }
    i++;
  }
  return -1;
}

export function findMatchingBrace(text, open) {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      i++;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') break;
        i++;
      }
      i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

// Insert "key": value into a top-level object property without reformatting
// the rest of the document. Returns null when the layout is unusual.
export function insertIntoObject(text, containerKey, key, value, indentUnit = '  ') {
  const open = findTopLevelObjectOpen(text, containerKey);
  if (open === -1) return null;
  const close = findMatchingBrace(text, open);
  if (close === -1) return null;
  const closeLineStart = text.lastIndexOf('\n', close) + 1;
  const closeIndent = text.slice(closeLineStart, close);
  const inner = text.slice(open + 1, close);
  const multiline = closeLineStart > open && /^[ \t]*$/.test(closeIndent);

  let out;
  if (inner.trim() === '' && !multiline) {
    // Inline empty container such as `"mcp": {}` — expand it in place using
    // the indentation of the line that holds the container key.
    const openLineStart = text.lastIndexOf('\n', open) + 1;
    const prefix = text.slice(openLineStart, open);
    const baseIndent = (/^[ \t]*/.exec(prefix) ?? [''])[0];
    const propIndent = `${baseIndent}${indentUnit}`;
    const serialized = JSON.stringify(value, null, indentUnit).replace(/\n/g, `\n${propIndent}`);
    const entry = `${JSON.stringify(key)}: ${serialized}`;
    out =
      text.slice(0, open + 1) +
      '\n' +
      `${propIndent}${entry}\n` +
      baseIndent +
      text.slice(close);
  } else {
    if (!multiline) return null;
    const propIndent = `${closeIndent}${indentUnit}`;
    const serialized = JSON.stringify(value, null, indentUnit).replace(/\n/g, `\n${propIndent}`);
    const entry = `${JSON.stringify(key)}: ${serialized}`;
    if (inner.trim() === '') {
      out =
        text.slice(0, closeLineStart) +
        `${propIndent}${entry}\n` +
        closeIndent +
        text.slice(close);
    } else {
      let k = closeLineStart - 1;
      while (k > open && /\s/.test(text[k])) k--;
      if (text[k] !== '}' && text[k] !== ']' && text[k] !== '"' && !/[0-9a-z]/.test(text[k])) {
        return null;
      }
      out =
        text.slice(0, k + 1) +
        ',\n' +
        `${propIndent}${entry}\n` +
        closeIndent +
        text.slice(close);
    }
  }
  try {
    JSON.parse(out);
  } catch {
    return null;
  }
  return out;
}
