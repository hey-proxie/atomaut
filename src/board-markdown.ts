// @ts-check
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The placeholder is not a bare number in spaces: ordinary prose contains ` 0 `, and a converter that reads its own output for a token the text can also contain corrupts the text.
 * @param i the index of the code span it stands for
 */
const SLOT = (i: number) => `§CODE${i}§`;

const cells = (row: string) => row.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/**
 * Does this line BEGIN a block? The branches' own predicates decide it, not the first character: a backtick starts a block only as a fence, and a dash only as a rule or a bullet.
 * @param line the line to ask about
 * @param next the line after it, which makes a table header a table when it is the separator
 */
const startsBlock = (line: string, next: string = "") => /^```/.test(line) || /^\s*$/.test(line)
  || /^---+\s*$/.test(line) || /^#{1,4}\s+/.test(line) || /^>\s?/.test(line)
  || /^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)
  || (/^\|/.test(line) && /^\|[\s:|-]+\|?\s*$/.test(next));

/**
 * One handler per block kind: it takes the lines and the cursor, and returns `[html, nextIndex]` when it claims the line or `null` when it does not, so `toHtml` is a loop over handlers.
 */
export type BlockHandler = (lines: string[], cursor: number) => [string, number] | null;

const fence: BlockHandler = (lines, start) => {
  if (!/^```/.test(lines[start])) return null;
  const end = endOfRun(lines, start + 1, (line) => !/^```/.test(line));
  return [`<pre><code>${escape(lines.slice(start + 1, end).join("\n"))}</code></pre>`, end + 1];
};

/**
 * The index of the first of `lines` from `start` on for which `isPart` is false, or `lines.length` when the run reaches the end.
 * @param lines the lines of the document
 * @param start the index the run starts from
 * @param isPart whether a line still belongs to the run
 */
function endOfRun(lines: string[], start: number, isPart: (line: string) => boolean): number {
  const after = lines.findIndex((line, index) => index >= start && !isPart(line));
  return after === -1 ? Math.max(start, lines.length) : after;
}

const blank: BlockHandler = (lines, i) => (/^\s*$/.test(lines[i]) ? ["", i + 1] : null);
const rule: BlockHandler = (lines, i) => (/^---+\s*$/.test(lines[i]) ? ["<hr/>", i + 1] : null);

const heading: BlockHandler = (lines, cursor) => {
  const match = /^(#{1,4})\s+(.*)$/.exec(lines[cursor]);
  return match ? [`<h${match[1].length}>${inline(match[2])}</h${match[1].length}>`, cursor + 1] : null;
};

/**
 * Inline: `code`, **bold**, *italic*, [text](url). Code first, so markup inside it stays literal.
 * @param text the inline text to convert
 */
export function inline(text: string) {
  const codes: string[] = [];
  let html = escape(text).replace(/`([^`]+)`/g, (_, c) => SLOT(codes.push(c) - 1));
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  return html.replace(/§CODE(\d+)§/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

const table: BlockHandler = (lines, cursor) => {
  if (!/^\|/.test(lines[cursor]) || !/^\|[\s:|-]+\|?\s*$/.test(lines[cursor + 1] ?? "")) return null;
  const head = cells(lines[cursor]);
  const rows: string[][] = [];
  let end = cursor + 2;
  for (; end < lines.length && /^\|/.test(lines[end]); end++) rows.push(cells(lines[end]));
  return [`<table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join("")}</tr></thead>`
    + `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}`
    + "</tbody></table>", end];
};

const quote: BlockHandler = (lines, start) => {
  if (!/^>\s?/.test(lines[start])) return null;
  const end = endOfRun(lines, start, (line) => /^>\s?/.test(line));
  const body = lines.slice(start, end).map((line) => line.replace(/^>\s?/, ""));
  return [`<blockquote>${toHtml(body.join("\n"))}</blockquote>`, end];
};

/**
 * @param tag the list's HTML tag, `ul` or `ol`
 * @param pattern the marker that starts each item
 */
const listOf = (tag: string, pattern: RegExp): BlockHandler => (lines, start) => {
  if (!pattern.test(lines[start])) return null;
  const end = endOfRun(lines, start, (line) => pattern.test(line));
  const items = lines.slice(start, end).map((line) => line.replace(pattern, ""));
  return [`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`, end];
};

const HANDLERS: BlockHandler[] = [fence, blank, rule, heading, table, quote,
  listOf("ul", /^\s*[-*]\s+/), listOf("ol", /^\s*\d+\.\s+/)];

/**
 * Converts the subset of markdown `board-document.ts` emits, one block at a time. A line no handler claims is a paragraph and is never dropped, because a fallback that can decline can delete a line.
 * A deliberate subset, not a markdown library, since a dependency would enter a repo whose isolation gate catches phantom dependencies. New syntax needs a handler here and a case in `board-markdown.test.ts`.
 * @param md the markdown text
 */
export function toHtml(md: string) {
  const lines = md.split("\n");
  const out: string[] = [];
  for (let cursor = 0; cursor < lines.length;) cursor = pushBlock(lines, cursor, out);
  return out.join("\n");
}

function pushBlock(lines: string[], start: number, out: string[]): number {
  const claimed = HANDLERS.reduce((hit: [string, number] | null, handler) => hit ?? handler(lines, start), null);
  return claimed ? pushClaimed(claimed, out) : pushParagraph(lines, start, out);
}

function pushParagraph(lines: string[], start: number, out: string[]): number {
  let cursor = start;
  const para = [lines[cursor++]];
  for (; cursor < lines.length && !startsBlock(lines[cursor], lines[cursor + 1] ?? ""); cursor++) para.push(lines[cursor]);
  out.push(`<p>${inline(para.join(" "))}</p>`);
  return cursor;
}

function pushClaimed(claimed: [string, number], out: string[]): number {
  const [html, next] = claimed;
  if (html) out.push(html);
  return next;
}
