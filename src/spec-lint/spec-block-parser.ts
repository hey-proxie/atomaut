/**
 * The reader of a `spec` block's text: a YAML subset, read into a value, or a refusal that names the line it cannot read. It is a leaf with no imports, so `spec-lint.ts` can load it before any install.
 */
import type { BlockLine, ParseResult, SpecLineError, SpecMap, SpecValue } from "./spec-block-parser.types.ts";

/** Where the reader is in a block's lines. The parsers move it forward as they read, and an item's `- key: v` line is read again as a mapping's first line. */
class Cursor {
  private readonly lines: BlockLine[];
  private at = 0;

  constructor(lines: BlockLine[]) {
    this.lines = lines;
  }

  /** The line the reader is on, or `undefined` past the last line. */
  current(): BlockLine | undefined {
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
  replaceCurrent(line: BlockLine): void {
    this.lines[this.at] = line;
  }
}

const KEY = /^([A-Za-z_][\w.-]*):(?:[ \t]+(.*))?$/;
const isItem = (text: string): boolean => text === "-" || text.startsWith("- ");
const DOUBLE_QUOTED = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/;
const SINGLE_QUOTED = /^'((?:[^']|'')*)'\s*(?:#.*)?$/;

function flowList(text: string, no: number): (SpecValue | null)[] {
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

function underItem(current: Cursor, indent: number): SpecValue | null {
  const next = current.current();
  return next !== undefined && next.indent > indent ? parseNode(current, next) : null;
}

/**
 * Under `key:` a list MAY sit at the key's own indent, which is how YAML is usually written.
 *
 * @param current the reader, on the line after the key
 * @param indent the key's indent
 */
function underKey(current: Cursor, indent: number): SpecValue | null {
  const next = current.current();
  return next !== undefined && next.indent === indent && isItem(next.text) ? parseSequence(current, indent) : underItem(current, indent);
}

/**
 * Reads the `- ` items at `indent`. A `- key: v` item opens a mapping whose later keys sit under `key`, so the item's line is read again as that mapping's first line.
 *
 * @param current the reader, on the first item
 * @param indent the items' indent
 */
function parseSequence(current: Cursor, indent: number): (SpecValue | null)[] {
  const items: (SpecValue | null)[] = [];
  for (let line = current.current(); line !== undefined && line.indent === indent && isItem(line.text); line = current.current()) {
    items.push(sequenceItem(current, indent, line));
  }
  return items;
}

/**
 * The value of the `- ` item on `line`, which the reader is on. A `- key: v` item is read again as a mapping's first line.
 *
 * @param current the reader, on the item's line
 * @param indent the items' indent
 * @param line the item's line
 */
function sequenceItem(current: Cursor, indent: number, line: BlockLine): SpecValue | null {
  const rest = line.text.slice(1).trimStart();
  if (rest === "") {
    current.advance();
    return underItem(current, indent);
  }
  if (KEY.test(rest)) return openItemMapping(current, indent, line);
  current.advance();
  return scalar(rest, line.no);
}

/**
 * The mapping a `- key: v` item opens: its line is replaced by the mapping's first line, indented past the dash.
 *
 * @param current the reader, on the item's line
 * @param indent the items' indent
 * @param line the item's line
 */
function openItemMapping(current: Cursor, indent: number, line: BlockLine): SpecMap {
  const rest = line.text.slice(1).trimStart();
  const inner = indent + (line.text.length - rest.length);
  current.replaceCurrent({ no: line.no, indent: inner, text: rest });
  return parseMapping(current, inner);
}

function scalar(raw: string, no: number): SpecValue | null {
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
    } catch (error) {
      throw Object.assign(new Error("a double-quoted value with an escape this reader cannot read", { cause: error }), { specLine: no });
    }
  }
  const single = SINGLE_QUOTED.exec(text);
  return single === null ? refuse(no, "a quoted value that is not closed on its line") : single[1].replaceAll("''", "'");
}

function parseMapping(current: Cursor, indent: number): SpecMap {
  const map: SpecMap = Object.create(null);
  for (let line = current.current(); line !== undefined && line.indent === indent && !isItem(line.text); line = current.current()) {
    const [key, value] = readMappingEntry(current, map, line);
    map[key] = value;
  }
  return map;
}

/**
 * Reads the `key: value` line the reader is on. A key that is already in `map` is refused before the value is read.
 *
 * @param current the reader, on the entry's line
 * @param map the mapping the entry goes into, which is read here and not written
 * @param line the entry's line, at the mapping's indent
 */
function readMappingEntry(current: Cursor, map: SpecMap, line: BlockLine): [string, SpecValue | null] {
  const match = KEY.exec(line.text);
  if (match === null) refuse(line.no, `expected \`key: value\`, found \`${line.text}\`; quote a value that contains \`: \``);
  const [, key, rest = ""] = match as RegExpExecArray;
  if (Object.hasOwn(map, key)) refuse(line.no, `the key \`${key}\` appears twice`);
  current.advance();
  return [key, rest.trim() === "" || rest.trimStart().startsWith("#") ? underKey(current, line.indent) : scalar(rest, line.no)];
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
function readBlock(text: string): SpecValue | null {
  const lines = linesOf(text);
  if (lines.length === 0) refuse(1, "the block is empty");
  const current = new Cursor(lines);
  const value = parseNode(current, lines[0]);
  const left = current.current();
  if (left !== undefined) refuse(left.no, "unexpected indentation");
  return value;
}

/**
 * The result of a refusal: the line and the reason. An error with no line of the reader's is not a refusal, so it is thrown on.
 *
 * @param error what was thrown
 */
function refusalOf(error: unknown): ParseResult {
  const line = (error as SpecLineError).specLine;
  if (typeof line !== "number") throw error;
  return { ok: false, line, reason: (error as Error).message };
}

/**
 * The node whose `first` line the reader `current` is on: a list when it is an item, else a mapping, at that line's indent.
 *
 * @param current the reader
 * @param first the line the reader is on
 */
function parseNode(current: Cursor, first: BlockLine): SpecValue | null {
  return isItem(first.text) ? parseSequence(current, first.indent) : parseMapping(current, first.indent);
}

function linesOf(text: string): BlockLine[] {
  const lines: BlockLine[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = blockLineOf(raw, index + 1);
    if (line !== null) lines.push(line);
  }
  return lines;
}

/**
 * The block line a raw line makes, or `null` for a blank or comment line.
 * @param raw the line as written
 * @param no the line's number in the spec
 */
function blockLineOf(raw: string, no: number): BlockLine | null {
  if (/^\s*(#.*)?$/.test(raw)) return null;
  const indent = raw.length - raw.trimStart().length;
  if (raw.slice(0, indent).includes("\t")) refuse(no, "a tab in the indentation; indent with spaces");
  return { no, indent, text: raw.trim() };
}
