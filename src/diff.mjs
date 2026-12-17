// Line-based unified diff using an LCS table. Zero external dependencies.

export function splitLines(text) {
  const lines = [];
  let i = 0;
  while (i < text.length) {
    const j = text.indexOf('\n', i);
    if (j === -1) {
      lines.push(text.slice(i));
      break;
    }
    lines.push(text.slice(i, j + 1));
    i = j + 1;
  }
  return lines;
}

export function diffOps(aLines, bLines) {
  const n = aLines.length;
  const m = bLines.length;
  const width = m + 1;
  const lcs = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (aLines[i] === bLines[j]) {
        lcs[i * width + j] = lcs[(i + 1) * width + j + 1] + 1;
      } else {
        const down = lcs[(i + 1) * width + j];
        const right = lcs[i * width + j + 1];
        lcs[i * width + j] = down >= right ? down : right;
      }
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  let oldNo = 1;
  let newNo = 1;
  while (i < n && j < m) {
    if (aLines[i] === bLines[j]) {
      ops.push({ type: ' ', line: aLines[i], oldNo, newNo });
      i++;
      j++;
      oldNo++;
      newNo++;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + j + 1]) {
      ops.push({ type: '-', line: aLines[i], oldNo, newNo });
      i++;
      oldNo++;
    } else {
      ops.push({ type: '+', line: bLines[j], oldNo, newNo });
      j++;
      newNo++;
    }
  }
  while (i < n) {
    ops.push({ type: '-', line: aLines[i], oldNo, newNo });
    i++;
    oldNo++;
  }
  while (j < m) {
    ops.push({ type: '+', line: bLines[j], oldNo, newNo });
    j++;
    newNo++;
  }
  return ops;
}

export function unifiedDiff(oldText, newText, oldLabel, newLabel, context = 3) {
  const aLines = splitLines(oldText);
  const bLines = splitLines(newText);
  const ops = diffOps(aLines, bLines);
  const out = [`--- ${oldLabel}\n`, `+++ ${newLabel}\n`];

  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].type === ' ') {
      idx++;
      continue;
    }
    const start = Math.max(0, idx - context);
    let last = idx;
    let j = idx;
    while (j < ops.length) {
      if (ops[j].type !== ' ') last = j;
      if (j - last > 2 * context) break;
      j++;
    }
    const end = Math.min(ops.length, last + context + 1);
    const hunk = ops.slice(start, end);
    let oldCount = 0;
    let newCount = 0;
    for (const op of hunk) {
      if (op.type !== '+') oldCount++;
      if (op.type !== '-') newCount++;
    }
    let oldStart = hunk[0].oldNo;
    let newStart = hunk[0].newNo;
    if (oldCount === 0) oldStart = Math.max(0, oldStart - 1);
    if (newCount === 0) newStart = Math.max(0, newStart - 1);
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n`);
    for (const op of hunk) {
      const line = op.line.endsWith('\n') ? op.line : `${op.line}\n`;
      out.push(`${op.type}${line}`);
    }
    idx = end;
  }
  return out.join('');
}
