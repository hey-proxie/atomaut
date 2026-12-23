/**
 * The small YAML grammar a build row's `spec` block is written in, read without a YAML parser: one block's value, or a thrown `SpecUnreadable` for anything outside that grammar.
 */
import { SpecUnreadable } from "./spec-unreadable.ts";

export type SpecValue = string | SpecValue[] | { [key: string]: SpecValue };
type SpecLine = { indent: number; text: string; raw: string; };

const SPEC_KEY_LINE = /^("[^"]*"|'[^']*'|[A-Za-z_][\w.-]*):(?:\s+(.*))?$/;

/**
 * The block's value, or a thrown `SpecUnreadable`. Read without a YAML parser, deliberately: `yaml` is a devDependency and this file runs from the tool's checkout without one, so anything outside the small grammar a spec uses is refused as unreadable rather than guessed at.
 * `spec-block-refusal.test.ts` parses the same blocks with `yaml` and asserts that the two agree, which makes this a reading of YAML rather than a second dialect. A `+` chomping indicator is read as clip, which no check here can tell apart.
 * @param source the spec block's text, without its fences
 */
export function parseSpecYaml(source: string): SpecValue {
  return new SpecReader(specLinesOf(source)).parse();
}

/** Reads one spec block's lines top-down: `at` is the line the reader is on, and a nested value reads on from there. */
class SpecReader {
  private readonly lines: SpecLine[];
  private at = 0;

  constructor(lines: SpecLine[]) {
    this.lines = lines;
  }

  parse(): SpecValue {
    this.skipBlank();
    if (this.at >= this.lines.length) return {};
    const value = this.node(this.lines[this.at]!.indent);
    this.skipBlank();
    if (this.at < this.lines.length) throw new SpecUnreadable(`line \`${this.lines[this.at]!.text.slice(0, 40)}\` is outside the block's top-level map`);
    return value;
  }

  private node(indent: number): SpecValue {
    return /^-(\s|$)/.test(this.lines[this.at]!.text) ? this.sequence(indent) : this.mapping(indent);
  }

  private sequence(indent: number): SpecValue[] {
    const items: SpecValue[] = [];
    for (this.skipBlank(); this.at < this.lines.length && this.lines[this.at]!.indent === indent && /^-(\s|$)/.test(this.lines[this.at]!.text); this.skipBlank()) {
      items.push(this.sequenceItem(indent));
    }
    return items;
  }

  private sequenceItem(indent: number): SpecValue {
    const line = this.lines[this.at]!;
    const rest = line.text.slice(1).trim();
    if (SPEC_KEY_LINE.test(rest)) return this.mappingItem(line, rest);
    this.at += 1;
    return this.valueAfter({ parentIndent: indent, rest, sameIndentSequence: false });
  }

  private mappingItem(line: SpecLine, rest: string): SpecValue {
    const offset = line.raw.indexOf(rest, line.indent + 1);
    this.lines[this.at] = { indent: offset, text: rest, raw: " ".repeat(offset) + rest };
    return this.mapping(offset);
  }

  private mapping(indent: number): { [key: string]: SpecValue } {
    const map: { [key: string]: SpecValue } = {};
    for (this.skipBlank(); this.at < this.lines.length && this.lines[this.at]!.indent === indent; this.skipBlank()) {
      const [key, value] = this.mappingEntry(map, indent);
      map[key] = value;
    }
    const stray = this.lines[this.at];
    if (stray && stray.indent > indent) throw new SpecUnreadable(`line \`${stray.text.slice(0, 40)}\` is indented under a value that cannot hold it`);
    return map;
  }

  private mappingEntry(map: { [key: string]: SpecValue }, indent: number): [string, SpecValue] {
    const line = this.lines[this.at]!;
    const found = SPEC_KEY_LINE.exec(line.text);
    if (!found) throw new SpecUnreadable(`line \`${line.text.slice(0, 40)}\` is not a \`key: value\` line`);
    const key = found[1]!.replace(/^(["'])(.*)\1$/, "$2");
    if (Object.hasOwn(map, key)) throw new SpecUnreadable(`the key \`${key}\` appears twice at one level`);
    this.at += 1;
    return [key, this.valueAfter({ parentIndent: indent, rest: found[2]?.trim() ?? "", sameIndentSequence: true })];
  }

  private valueAfter({ parentIndent, rest, sameIndentSequence }: { parentIndent: number; rest: string; sameIndentSequence: boolean; }): SpecValue {
    if (/^[|>][+-]?(?:\s+#.*)?$/.test(rest)) return this.blockScalar(parentIndent, rest);
    if (rest !== "" && !rest.startsWith("#")) return readSpecScalar(rest);
    const deeper = this.nextDeeper(parentIndent);
    if (deeper) return this.node(deeper.indent);
    this.skipBlank();
    const same = this.lines[this.at];
    const isSameSequenceItem = sameIndentSequence && same && same.indent === parentIndent && /^-(\s|$)/.test(same.text);
    if (isSameSequenceItem) return this.node(parentIndent);
    return "";
  }

  private nextDeeper(than: number): SpecLine | null {
    this.skipBlank();
    const line = this.lines[this.at];
    return line && line.indent > than ? line : null;
  }

  private blockScalar(parentIndent: number, header: string): string {
    const folded = header.startsWith(">");
    const taken = this.linesUnder(parentIndent);
    const blockIndent = taken.find((line) => line.text !== "")?.indent ?? -1;
    const body = taken.map((line) => (line.text === "" ? "" : line.raw.slice(blockIndent)));
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    const text = body.join(folded ? " " : "\n");
    return header.includes("-") || text === "" ? text : `${text}\n`;
  }

  private linesUnder(parentIndent: number): SpecLine[] {
    const taken: SpecLine[] = [];
    for (; this.at < this.lines.length && (this.lines[this.at]!.text === "" || this.lines[this.at]!.indent > parentIndent); this.at += 1) taken.push(this.lines[this.at]!);
    return taken;
  }

  private skipBlank(): void {
    while (this.atIsBlank()) this.at += 1;
  }

  private atIsBlank(): boolean {
    return this.at < this.lines.length && (this.lines[this.at]!.text === "" || this.lines[this.at]!.text.startsWith("#"));
  }
}

/**
 * The block's lines, each with its indent, trimmed text and raw text, or a thrown `SpecUnreadable` for a tab-indented one.
 * @param source the spec block's text
 */
function specLinesOf(source: string): SpecLine[] {
  return source.split("\n").map((raw) => {
    if (/^\s*\t/.test(raw)) throw new SpecUnreadable("a line is indented with a tab, which YAML does not allow");
    return { indent: raw.length - raw.trimStart().length, text: raw.trim(), raw };
  });
}

/**
 * One scalar, flow list or empty flow map from the text after `key:` or `- `.
 * @param rest the text after `key:` or `- `
 */
function readSpecScalar(rest: string): SpecValue {
  const text = rest.startsWith("\"") || rest.startsWith("'") ? rest.replace(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*(?:#.*)?$/, "$1") : rest.replace(/\s+#.*$/, "").trim();
  if (text === "~" || text === "null") return "";
  if (text === "[]") return [];
  if (text === "{}") return {};
  if (text.startsWith("\"") || text.startsWith("'")) return unquoteSpecScalar(text);
  if (/^[&*!{|>]/.test(text) && !/^[|>][+-]?$/.test(text)) throw new SpecUnreadable(`\`${text.slice(0, 20)}\` (an anchor, alias, tag or flow map) is not read in a spec block`);
  if (text.startsWith("[")) return flowListOf(text);
  return text;
}

function flowListOf(text: string): SpecValue[] {
  if (!text.endsWith("]") || /[[{]/.test(text.slice(1, -1))) throw new SpecUnreadable(`the flow list \`${text.slice(0, 30)}\` is nested or not closed on its line`);
  return text.slice(1, -1).split(",").map((item) => item.trim()).filter((item) => item !== "").map((item) => String(readSpecScalar(item)));
}

function unquoteSpecScalar(text: string): string {
  if (text.startsWith("\"")) {
    if (!/^"(?:[^"\\]|\\.)*"$/.test(text)) throw new SpecUnreadable(`the double-quoted scalar \`${text}\` is not closed on its line`);
    return text.slice(1, -1).replace(/\\(["\\n])/g, (_all, c: string) => (c === "n" ? "\n" : c));
  }
  if (!/^'(?:[^']|'')*'$/.test(text)) throw new SpecUnreadable(`the single-quoted scalar \`${text}\` is not closed on its line`);
  return text.slice(1, -1).replaceAll("''", "'");
}
