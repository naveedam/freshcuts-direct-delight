import { Fragment, type ReactNode } from 'react';

// A small Markdown renderer for Assistant answers: paragraphs, bullet and numbered lists,
// tables, **bold**, *italic* and `code`. It builds React elements only (no raw HTML), so
// nothing in an answer can run as code.

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${keyBase}-${i++}`;
    if (tok.startsWith('**')) out.push(<strong key={k}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('`')) out.push(<code key={k} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{tok.slice(1, -1)}</code>);
    else out.push(<em key={k}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isDivider = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const looksNumeric = (s: string) => /^[-+]?[₹]?\s?[\d,]+(\.\d+)?\s?%?$/.test(s.replace(/\*\*/g, ''));

export function AssistantMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let b = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    // Table
    if (isTableRow(line) && i + 1 < lines.length && isDivider(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]));
      const numericCol = head.map((_, c) => rows.length > 0 && rows.every((r) => !r[c] || looksNumeric(r[c])));
      blocks.push(
        <div key={b++} className="overflow-x-auto my-2">
          <table className="text-sm border-collapse">
            <thead>
              <tr>{head.map((h, c) => (
                <th key={c} className={`border-b border-border px-2 py-1 font-medium ${numericCol[c] ? 'text-right' : 'text-left'}`}>{inline(h, `h${b}-${c}`)}</th>
              ))}</tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="border-b border-border/50 last:border-0">
                  {head.map((_, c) => (
                    <td key={c} className={`px-2 py-1 whitespace-nowrap ${numericCol[c] ? 'text-right tabular-nums' : ''}`}>{inline(r[c] ?? '', `c${b}-${ri}-${c}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Bullet or numbered list
    const bullet = /^\s*[-*•]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const re = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && (re.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (re.test(lines[i])) items.push(lines[i].replace(re, ''));
        else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag key={b++} className={`${ordered ? 'list-decimal' : 'list-disc'} pl-5 space-y-1 my-2`}>
          {items.map((it, k) => <li key={k}>{inline(it, `l${b}-${k}`)}</li>)}
        </Tag>,
      );
      continue;
    }

    // Heading (shown as a bold line)
    const h = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      blocks.push(<p key={b++} className="font-semibold mt-3 mb-1">{inline(h[1], `t${b}`)}</p>);
      i++;
      continue;
    }

    // Paragraph: consecutive plain lines
    const para: string[] = [lines[i++]]; // always take this line, so a stray '|' line can't stall the loop
    while (i < lines.length && lines[i].trim() && !isTableRow(lines[i]) && !bullet.test(lines[i]) && !numbered.test(lines[i]) && !/^\s*#{1,6}\s/.test(lines[i])) {
      para.push(lines[i++]);
    }
    blocks.push(
      <p key={b++} className="my-2 first:mt-0 last:mb-0">
        {para.map((p, k) => <Fragment key={k}>{k > 0 && <br />}{inline(p, `p${b}-${k}`)}</Fragment>)}
      </p>,
    );
  }

  return <div className="text-sm leading-relaxed">{blocks}</div>;
}
