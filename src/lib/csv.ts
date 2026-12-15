// Small CSV reader and writer that survives Excel: quotes, line breaks, semicolons and the hidden mark at the start.
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, ''), head = s.slice(0, s.search(/\r|\n|$/));
  const count = (c: string) => head.split(c).length, sep = [',', ';', '\t'].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  const endCell = () => { row.push(cell.trim().replace(/^'(?=[=+@\-\t])/, '')); cell = ''; };
  const endRow = () => { endCell(); if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === sep) endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}
/** Text that a spreadsheet would run as a formula is marked as plain text. */
const safe = (v: string | number | null) => { const s = String(v ?? ''); return typeof v === 'string' && /^[=+@\-\t\r]/.test(s) ? `'${s}` : s; };
export const toCsv = (rows: (string | number | null)[][]) =>
  `﻿${rows.map(r => r.map(v => { const s = safe(v); return /[",;\n\r\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n')}\r\n`;
/** Turns the rows into objects by heading. Headings may use spaces, capitals or underscores. */
export function table(text: string): { line: number; cells: Record<string, string> }[] {
  const [head = [], ...rows] = parseCsv(text), keys = head.map(h => h.toLowerCase().replace(/[\s_-]+/g, '_'));
  return rows.map((r, i) => ({ line: i + 2, cells: Object.fromEntries(keys.map((k, n) => [k, r[n] ?? ''])) }));
}
