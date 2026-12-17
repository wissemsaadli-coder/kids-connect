/**
 * Reads a list of students from CSV text (Excel "Save as CSV": comma or
 * semicolon). The first two columns are first name and last name; a header
 * row is skipped when it is recognised. Nothing is sent until the teacher
 * checks the preview.
 */
export interface ParsedStudent {
  firstName: string;
  lastName: string;
}

const HEADER = /^(first|pr[ée]nom|nom|name|الاسم|اللقب|last)/i;

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else quoted = !quoted;
    } else if (ch === sep && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export function parseStudentsCsv(text: string): ParsedStudent[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const sep =
    (lines[0]!.match(/;/g)?.length ?? 0) > (lines[0]!.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows = lines.map((l) => splitLine(l, sep));
  if (HEADER.test(rows[0]![0] ?? '')) rows.shift();
  return rows
    .filter((r) => r[0] || r[1])
    .map((r) => ({ firstName: r[0] ?? '', lastName: r[1] ?? '' }));
}
