/**
 * The reader of a `spec` block's text: a YAML subset, read into a value, or a refusal that names the line it cannot read. It is a leaf with no imports, so `spec-lint.ts` can load it before any install.
 */
export type SpecValue = string | boolean | null | SpecValue[] | { [key: string]: SpecValue };
export type SpecMap = { [key: string]: SpecValue };
export type ParseResult = { ok: true; value: SpecValue } | { ok: false; line: number; reason: string };

type Line = { no: number; indent: number; text: string };

/** Where the reader is in a block's lines. The parsers move it forward as they read, and an item's `- key: v` line is read again as a mapping's first line. */
class Cursor {
  private readonly lines: Line[];
  private at = 0;

  constructor(lines: Line[]) {
    this.lines = lines;
  }

  /** The line the reader is on, or `undefined` past the last line. */
  current(): Line | undefined {
    return this.lines[this.at];
  }

  /** Moves the reader to the next line. */
  advance(): void {
    this.at += 1;
  }

  /**
   * Puts `line` in place of the line the reader is on, so the next parser reads it instead.
   *
   * @param line the line that takes the reader's place
   */
  replaceCurrent(line: Line): void {
    this.lines[this.at] = line;
  }
}

const KEY = /^([A-Za-z_][\w.-]*):(?:[ \t]+(.*))?$/;
const isItem = (text: string): boolean => text === "-" || text.startsWith("- ");
const DOUBLE_QUOTED = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/;
const SINGLE_QUOTED = /^'((?:[^']|'')*)'\s*(?:#.*)?$/;

function flowList(text: string, no: number): SpecValue[] {
  if (!text.endsWith("]")) refuse(no, "a `[` list that does not close on its line; write one item per `- ` line");
  return flowItems(text.slice(1, -1)).map((item) => {
    if (/^\s*[[{]/.test(item)) refuse(no, "a list inside a flow list; write one item per `- ` line");
    return scalar(item, no);
  });
}

/**
 * Splits a flow list's inside on the commas that are not inside a quote.
 *
 * @param inside the text between a flow list's brackets
 */
function flowItems(inside: string): string[] {
  const pieces = [""];
  let quote = "";
  for (const char of inside) {
    if (quote === "" && char === ",") pieces.push("");
    else {
      quote = quoteAfter(quote, char);
      pieces[pieces.length - 1] += char;
    }
  }
  return pieces.length === 1 && pieces[0].trim() === "" ? [] : pieces;
}

/**
 * The quote a scan is inside after reading `char`: a `"` or `'` outside a quote opens one, and the same character inside one closes it.
 *
 * @param quote the quote the scan is inside, or `""` outside any
 * @param char the character just read
 */
export function quoteAfter(quote: string, char: string): string {
  if (quote === "") return char === "'" || char === '"' ? char : "";
  return char === quote ? "" : quote;
}

/**
 * The reader refuses what it cannot read: `line` is counted from the first line of the block.
 *
 * @param line the line of the block the refusal names, counted from its first line
 * @param reason what the reader cannot read, in words a writer can act on
 */
function refuse(line: number, reason: string): never {
  throw Object.assign(new Error(reason), { specLine: line });
}

function underItem(cur: Cursor, indent: number): SpecValue {
  const next = cur.current();
  return next !== undefined && next.indent > indent ? parseNode(cur, next) : null;
}

/**
 * Under `key:` a list MAY sit at the key's own indent, which is how YAML is usually written.
 *
 * @param cur the reader, on the line after the key
 * @param indent the key's indent
 */
function underKey(cur: Cursor, indent: number): SpecValue {
  const next = cur.current();
  return next !== undefined && next.indent === indent && isItem(next.text) ? parseSequence(cur, indent) : underItem(cur, indent);
}

/**
 * Reads the `- ` items at `indent`. A `- key: v` item opens a mapping whose later keys sit under `key`, so the item's line is read again as that mapping's first line.
 *
 * @param cur the reader, on the first item
 * @param indent the items' indent
 */
function parseSequence(cur: Cursor, indent: number): SpecValue[] {
  const items: SpecValue[] = [];
  for (let line = cur.current(); line !== undefined && line.indent === indent && isItem(line.text); line = cur.current()) {
    items.push(sequenceItem(cur, indent, line));
  }
  return items;
}

/**
 * The value of the `- ` item on `line`, which the reader is on. A `- key: v` item is read again as a mapping's first line.
 *
 * @param cur the reader, on the item's line
 * @param indent the items' indent
 * @param line the item's line
 */
function sequenceItem(cur: Cursor, indent: number, line: Line): SpecValue {
  const rest = line.text.slice(1).trimStart();
  if (rest === "") {
    cur.advance();
    return underItem(cur, indent);
  }
  if (KEY.test(rest)) return openItemMapping(cur, indent, line);
  cur.advance();
  return scalar(rest, line.no);
}

/**
 * The mapping a `- key: v` item opens: its line is replaced by the mapping's first line, indented past the dash.
 *
 * @param cur the reader, on the item's line
 * @param indent the items' indent
 * @param line the item's line
 */
function openItemMapping(cur: Cursor, indent: number, line: Line): SpecMap {
  const rest = line.text.slice(1).trimStart();
  const inner = indent + (line.text.length - rest.length);
  cur.replaceCurrent({ no: line.no, indent: inner, text: rest });
  return parseMapping(cur, inner);
}

function scalar(raw: string, no: number): SpecValue {
  const text = raw.trim();
  if (text.startsWith("[")) return flowList(text, no);
  if (/^["']/.test(text)) return quoted(text, no);
  if (/^[{|>&*!%@`]/.test(text)) refuse(no, `a value starting with \`${text[0]}\`, which YAML reserves; write it as a quoted string`);
  const plain = text.replace(/\s+#.*$/, "");
  if (/:(\s|$)/.test(plain)) refuse(no, "a plain value containing `: `; quote it");
  if (plain === "true" || plain === "false") return plain === "true";
  return plain === "null" || plain === "~" ? null : plain;
}

function quoted(text: string, no: number): string {
  const double = DOUBLE_QUOTED.exec(text);
  if (double !== null) {
    try {
      return JSON.parse(`"${double[1]}"`);
    } catch (cause) {
      throw Object.assign(new Error("a double-quoted value with an escape this reader cannot read", { cause }), { specLine: no });
    }
  }
  const single = SINGLE_QUOTED.exec(text);
  return single === null ? refuse(no, "a quoted value that is not closed on its line") : single[1].replace(/''/g, "'");
}

function parseMapping(cur: Cursor, indent: number): SpecMap {
  const map: SpecMap = Object.create(null);
  for (let line = cur.current(); line !== undefined && line.indent === indent && !isItem(line.text); line = cur.current()) {
    const [key, value] = readMappingEntry(cur, map, line);
    map[key] = value;
  }
  return map;
}

/**
 * Reads the `key: value` line the reader is on. A key that is already in `map` is refused before the value is read.
 *
 * @param cur the reader, on the entry's line
 * @param map the mapping the entry goes into, which is read here and not written
 * @param line the entry's line, at the mapping's indent
 */
function readMappingEntry(cur: Cursor, map: SpecMap, line: Line): [string, SpecValue] {
  const match = KEY.exec(line.text);
  if (match === null) refuse(line.no, `expected \`key: value\`, found \`${line.text}\`; quote a value that contains \`: \``);
  const [, key, rest = ""] = match as RegExpExecArray;
  if (Object.hasOwn(map, key)) refuse(line.no, `the key \`${key}\` appears twice`);
  cur.advance();
  return [key, rest.trim() === "" || rest.trimStart().startsWith("#") ? underKey(cur, line.indent) : scalar(rest, line.no)];
}

/**
 * The block's text as a value. THE SUBSET: mappings, `- ` lists, plain and quoted scalars, `true`/`false`/`null`, one-line `[a, b]` lists, `#` comment lines.
 * No block scalars (`|`, `>`), anchors, tags, flow mappings or multiple documents: each is a `reason` naming its line, never a guess, because a spec
 * read wrongly and linted as clean is the one failure this file exists to prevent. It does not use `yaml`, a devDependency that a published atomaut does not carry.
 *
 * @param text the text between a `spec` block's fences
 */
export function parseSpec(text: string): ParseResult {
  try {
    return { ok: true, value: readBlock(text) };
  } catch (error) {
    return refusalOf(error);
  }
}

/**
 * The block's value. Its refusals are thrown with the line they name, and {@link parseSpec} turns them into a result.
 *
 * @param text the text between a `spec` block's fences
 */
function readBlock(text: string): SpecValue {
  const lines = linesOf(text);
  if (lines.length === 0) refuse(1, "the block is empty");
  const cur = new Cursor(lines);
  const value = parseNode(cur, lines[0]);
  const left = cur.current();
  if (left !== undefined) refuse(left.no, "unexpected indentation");
  return value;
}

/**
 * The result of a refusal: the line and the reason. An error with no line of the reader's is not a refusal, so it is thrown on.
 *
 * @param error what was thrown
 */
function refusalOf(error: unknown): ParseResult {
  const line = (error as { specLine?: unknown }).specLine;
  if (typeof line !== "number") throw error;
  return { ok: false, line, reason: (error as Error).message };
}

/**
 * The node whose `first` line the reader `cur` is on: a list when it is an item, else a mapping, at that line's indent.
 *
 * @param cur the reader
 * @param first the line the reader is on
 */
function parseNode(cur: Cursor, first: Line): SpecValue {
  return isItem(first.text) ? parseSequence(cur, first.indent) : parseMapping(cur, first.indent);
}

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    if (/^\s*(#.*)?$/.test(raw)) return;
    const indent = raw.length - raw.trimStart().length;
    if (raw.slice(0, indent).includes("\t")) refuse(index + 1, "a tab in the indentation; indent with spaces");
    lines.push({ no: index + 1, indent, text: raw.trim() });
  });
  return lines;
}
