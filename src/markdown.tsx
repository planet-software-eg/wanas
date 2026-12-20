import type {ReactNode} from 'react';

/**
 * Replies are written by a model that still likes markdown, and the bubble used to print it
 * literally: `**` around every other word, `###` in front of headings, and pipe tables that a
 * phone renders as unreadable noise. This turns that text into real formatting instead, and it
 * is written to run on a half-finished answer: a marker whose pair has not arrived yet is
 * dropped rather than shown, so streaming never flashes asterisks or pipes at the reader.
 *
 * No dependency: the surface is small (emphasis, inline code, headings, lists, quotes, fenced
 * blocks) and every rule here is chosen so that a partial line renders as clean text.
 */

type Block =
  | {kind: 'p'; text: string}
  | {kind: 'h'; level: number; text: string}
  | {kind: 'ul'; items: string[]}
  | {kind: 'ol'; items: string[]}
  | {kind: 'quote'; text: string}
  | {kind: 'code'; text: string}
  | {kind: 'table'; head: string[]; rows: string[][]}
  | {kind: 'hr'};

/* ---------- inline ---------- */

const BULLET = /^\s{0,3}(?:[-*•+–]|\u2022)\s+(.*)$/;
const NUMBERED = /^\s{0,3}(\d{1,2}|[٠-٩]{1,2})\s*[.)\-]\s+(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s*(.*?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(?:```|~~~)/;
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LINK = /^\[([^\]]*)\]\(([^)\s]+)\)/;

const hasPipe = (line: string) => line.includes('|');

/** A row of a pipe table, with the outer pipes and the padding taken off. */
const cells = (line: string) =>
  line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());

/**
 * Splits one line into text and formatting. An opening marker with no closing partner is
 * removed and its text kept: that is the streaming case, and it is also what keeps a stray
 * asterisk in the model's prose from reaching the screen.
 */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let plain = '';
  let i = 0;
  let n = 0;

  const flush = () => {
    if (plain) {
      out.push(plain);
      plain = '';
    }
  };

  while (i < text.length) {
    const rest = text.slice(i);

    if (rest[0] === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        flush();
        out.push(<code key={`${key}c${n++}`}>{text.slice(i + 1, close)}</code>);
        i = close + 1;
        continue;
      }
      i += 1;
      continue;
    }

    if (rest.startsWith('**') || rest.startsWith('__')) {
      const marker = rest.slice(0, 2);
      const close = text.indexOf(marker, i + 2);
      if (close > i + 2) {
        flush();
        out.push(<strong key={`${key}b${n++}`}>{inline(text.slice(i + 2, close), `${key}b${n}`)}</strong>);
        i = close + 2;
        continue;
      }
      i += 2;
      continue;
    }

    if (rest.startsWith('~~')) {
      const close = text.indexOf('~~', i + 2);
      if (close > i + 2) {
        flush();
        out.push(<del key={`${key}s${n++}`}>{inline(text.slice(i + 2, close), `${key}s${n}`)}</del>);
        i = close + 2;
        continue;
      }
      i += 2;
      continue;
    }

    if (rest[0] === '*' || rest[0] === '_') {
      const marker = rest[0];
      const close = text.indexOf(marker, i + 1);
      if (close > i + 1 && text[close + 1] !== marker) {
        flush();
        out.push(<em key={`${key}i${n++}`}>{inline(text.slice(i + 1, close), `${key}i${n}`)}</em>);
        i = close + 1;
        continue;
      }
      i += 1;
      continue;
    }

    if (rest[0] === '[') {
      const link = LINK.exec(rest);
      if (link) {
        flush();
        out.push(
          <a key={`${key}a${n++}`} href={link[2]} target="_blank" rel="noopener noreferrer">
            {link[1] || link[2]}
          </a>,
        );
        i += link[0].length;
        continue;
      }
    }

    // A lone hash left in the middle of a line is noise, not a heading.
    if (rest[0] === '#' && /^#{1,6}\s/.test(rest)) {
      i += rest.match(/^#+/)![0].length;
      continue;
    }

    plain += rest[0];
    i += 1;
  }

  flush();
  return out;
}

/* ---------- blocks ---------- */

/**
 * Turns the answer into blocks. The table rule is the important one: a header row followed by a
 * dash separator becomes a table, and every row of it later renders as a `label: value` line.
 * A line that merely contains a pipe becomes a dot-separated line, so a pipe never survives to
 * the screen even while the answer is still arriving.
 */
export function parse(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (FENCE.test(line)) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i += 1;
      blocks.push({kind: 'code', text: body.join('\n')});
      continue;
    }

    if (RULE.test(line)) {
      blocks.push({kind: 'hr'});
      i += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading && (heading[2] || line.trim().replace(/#/g, '') === '')) {
      const text = heading[2].trim();
      if (text) blocks.push({kind: 'h', level: heading[1].length, text});
      i += 1;
      continue;
    }

    if (hasPipe(line) && i + 1 < lines.length && SEPARATOR.test(lines[i + 1]) && hasPipe(lines[i])) {
      // The header row names the columns; the rows under it are the data, and each one becomes a
      // line of its own. On a phone that reads; a pipe grid does not.
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && hasPipe(lines[i])) {
        const row = cells(lines[i]);
        if (row.some(cell => cell)) rows.push(row);
        i += 1;
      }
      blocks.push({kind: 'table', head, rows});
      continue;
    }

    if (BULLET.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const item = BULLET.exec(lines[i]);
        if (item) {
          items.push(item[1].trim());
          i += 1;
          continue;
        }
        // An indented line under a bullet continues it.
        if (items.length && /^\s{2,}\S/.test(lines[i])) {
          items[items.length - 1] += ' ' + lines[i].trim();
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({kind: 'ul', items});
      continue;
    }

    if (NUMBERED.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const item = NUMBERED.exec(lines[i]);
        if (item) {
          items.push(item[2].trim());
          i += 1;
          continue;
        }
        if (items.length && /^\s{2,}\S/.test(lines[i])) {
          items[items.length - 1] += ' ' + lines[i].trim();
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({kind: 'ol', items});
      continue;
    }

    if (QUOTE.test(line)) {
      const parts: string[] = [];
      while (i < lines.length) {
        const quoted = QUOTE.exec(lines[i]);
        if (quoted) {
          parts.push(quoted[1]);
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({kind: 'quote', text: parts.join(' ')});
      continue;
    }

    // Anything else is prose: consecutive lines join, and a stray pipe row is flattened.
    const parts: string[] = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim() || FENCE.test(current) || RULE.test(current) || HEADING.test(current) || BULLET.test(current) || NUMBERED.test(current) || QUOTE.test(current)) break;
      parts.push(hasPipe(current) ? cells(current).filter(Boolean).join(' · ') : current.trim());
      i += 1;
    }
    if (parts.length) blocks.push({kind: 'p', text: parts.join(' ')});
  }

  return blocks;
}

/* ---------- render ---------- */

const keyed = (blocks: Block[]) => blocks.map((block, index) => ({block, key: `b${index}`}));

export function Markdown({text}: {text: string}) {
  const blocks = parse(text);
  return (
    <div className="md" dir="auto">
      {keyed(blocks).map(({block, key}) => {
        switch (block.kind) {
          case 'h': {
            const Tag = (block.level <= 2 ? 'h3' : 'h4') as 'h3' | 'h4';
            return <Tag key={key}>{inline(block.text, key)}</Tag>;
          }
          case 'ul':
            return (
              <ul key={key}>
                {block.items.map((item, index) => <li key={`${key}-${index}`}>{inline(item, `${key}-${index}`)}</li>)}
              </ul>
            );
          case 'ol':
            return (
              <ol key={key}>
                {block.items.map((item, index) => <li key={`${key}-${index}`}>{inline(item, `${key}-${index}`)}</li>)}
              </ol>
            );
          case 'quote':
            return <blockquote key={key}>{inline(block.text, key)}</blockquote>;
          case 'code':
            return <pre key={key}><code>{block.text}</code></pre>;
          case 'hr':
            return <hr key={key}/>;
          case 'table': {
            // A phone cannot read a pipe grid, so each row becomes one label/value line. With
            // three or more columns the header names the values, which keeps them meaningful.
            const label = (row: string[]) =>
              row
                .slice(1)
                .map((cell, index) => (block.head[index + 1] ? `${block.head[index + 1]} ${cell}` : cell))
                .join(' · ');
            const rows = block.rows.length ? block.rows : [block.head];
            return (
              <div className="md-table" key={key}>
                {rows.map((row, index) => (
                  <div className={'md-row' + (row.length > 1 ? ' md-row-pair' : '')} key={`${key}-${index}`}>
                    <span className="md-key">{inline(row[0], `${key}-${index}k`)}</span>
                    {row.length > 1 && <span className="md-val">{inline(label(row), `${key}-${index}v`)}</span>}
                  </div>
                ))}
              </div>
            );
          }
          default:
            return <p key={key}>{inline(block.text, key)}</p>;
        }
      })}
    </div>
  );
}

/* ---------- plain text, for the copy button ---------- */

const bare = (text: string) =>
  text
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*|__|~~/g, '')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1$2')
    .replace(/(^|[\s(])_([^_\n]+)_/g, '$1$2')
    .replace(/\[([^\]]*)\]\(([^)\s]+)\)/g, '$1 ($2)')
    .replace(/#{1,6}\s+/g, '')
    .replace(/[*|#]/g, '')
    .trim();

/** The same answer as plain readable text: what the copy button puts on the clipboard. */
export function plainText(source: string): string {
  return parse(source)
    .map(block => {
      switch (block.kind) {
        case 'h':
        case 'quote':
          return bare(block.text);
        case 'ul':
          return block.items.map(item => '• ' + bare(item)).join('\n');
        case 'ol':
          return block.items.map((item, index) => `${index + 1}. ` + bare(item)).join('\n');
        case 'code':
          return block.text;
        case 'table': {
          const rows = block.rows.length ? block.rows : [block.head];
          return rows
            .map(row => {
              if (row.length < 2) return bare(row[0]);
              const values = row
                .slice(1)
                .map((cell, index) => (block.head[index + 1] ? `${block.head[index + 1]} ${cell}` : cell))
                .join(' · ');
              return `${bare(row[0])}: ${bare(values)}`;
            })
            .join('\n');
        }
        case 'hr':
          return '';
        default:
          return bare(block.text);
      }
    })
    .filter(Boolean)
    .join('\n\n');
}
