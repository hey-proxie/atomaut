/**
 * The leftovers a merged pull request wrote, in its body and in the markdown sections it added (HEY-656). A leftover is a table row, when a column after the first is headed with a word such as cause or reason; under a heading such as
 * "Left" or "Open", a list item that starts with a bold label, or a `###` section. Nothing under a heading that starts with "Fixed", "Moved" or "Break check" is one, nor a row of a table of faults
 * put in on purpose, nor a row that says there is nothing to fix. Nor anything in a file added as test data (HEY-720). PURE.
 */
import type { FindingsSection, MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Found, Heading, Open } from "./sibling-results.types.ts";

const LEFT_OUT = /^(?:fixed|moved|break[- ]check)\b/i;
const LEFT_OPEN = /^(?:left|open|not fixed|still|remaining|unexplained)\b/i;
const REASON_COLUMN = /\b(?:cause|reason|why|seen|lead|ruled out)\b/i;
/** The heading of a column of faults a break check put in: why one was not caught is no leftover. */
const FAULT_COLUMN = /^(?:fault\b|not caught\b)/i;
const NOTHING_TO_FIX = /\bnothing to fix\b/i;
const HEADING = /^(#{1,6})\s+(.*)$/;
const BOLD_ITEM = /^\s{0,3}[*+-]\s+\*\*(.+?)\*\*(.*)$/;
const FENCE = /^\s*(?:```|~~~)/;
/** A folder that holds test data, by its whole name: what is written there is copied, and left by nobody. */
const TEST_DATA_FOLDER = /^(?:fixtures?|__fixtures__|replays?|test[-_]?data|evals)$/i;

/** The most characters kept of a place and of a reason. */
const PLACE_CHARS = 200;
export const REASON_CHARS = 2000;

/** The leftovers of a merged pull request: those of its `body`, then those of the `sections` it added, file by file, test data left out. */
export function leftoversOf({ body, sections }: Pick<MergedFindings, "body" | "sections">): Found[] {
  const written = sections.filter(({ file }) => !isTestData(file));
  const files = Map.groupBy(written, ({ file }) => file).values().toArray();
  return [body, ...files.map(textOf)].flatMap(leftoversIn);
}

const isTestData = (path: string): boolean => path.split("/").slice(0, -1).some((folder) => TEST_DATA_FOLDER.test(folder));

const textOf = (sections: readonly FindingsSection[]): string => sections.map(({ heading, text }) => `${heading}\n\n${text}`).join("\n\n");

/** The leftovers of one `markdown` document. */
function leftoversIn(markdown: string): Found[] {
  return new Reading().of(markdown.split(/\r?\n/));
}

/** The walk over one document's lines, which keeps the headings above the line it is on. */
class Reading {
  private readonly found: Found[] = [];
  private above: Heading[] = [];
  private open: Open | null = null;
  private table: string[] = [];
  private isFenced = false;

  of(lines: readonly string[]): Found[] {
    for (const line of lines) this.take(line);
    this.endTable();
    this.close();
    return this.found;
  }

  private take(line: string): void {
    if (FENCE.test(line)) this.isFenced = !this.isFenced;
    const heading = this.isFenced ? null : HEADING.exec(line);
    if (heading !== null) this.enter({ level: heading[1].length, words: oneLine(heading[2]) });
    else if (!this.isFenced && line.trimStart().startsWith("|")) this.table.push(line.trim());
    else this.takeText(line);
  }

  private takeText(line: string): void {
    this.endTable();
    if (this.open !== null && this.open.level !== null) this.open.lines.push(line);
    else if (!this.isFenced) this.takeItem(line);
  }

  /** A `line` that is a list item under a heading of what is left, or one of the indented lines that go on from it. */
  private takeItem(line: string): void {
    const item = BOLD_ITEM.exec(line);
    if (item === null && this.open !== null && /^\s+\S/.test(line)) {
      this.open.lines.push(line);
      return;
    }
    this.close();
    if (item !== null && this.isLeftOpen() && !this.isLeftOut()) this.open = { place: item[1], lines: [item[2].replace(/^[\s:—–-]+/, "")], level: null };
  }

  private enter(heading: Heading): void {
    this.endTable();
    const section = this.open;
    const isWithin = section !== null && section.level !== null && heading.level > section.level;
    if (!isWithin) this.close();
    this.above = [...this.above.filter(({ level }) => level < heading.level), heading];
    if (isWithin) section.lines.push(heading.words);
    else if (heading.level >= 3 && this.isUnderLeftOpen() && !this.isLeftOut()) this.open = { place: heading.words, lines: [], level: heading.level };
  }

  private isLeftOut(): boolean {
    return this.above.some(({ words }) => LEFT_OUT.test(words));
  }

  private isLeftOpen(): boolean {
    return this.above.some(({ words }) => LEFT_OPEN.test(words));
  }

  private isUnderLeftOpen(): boolean {
    return this.above.slice(0, -1).some(({ words }) => LEFT_OPEN.test(words));
  }

  private endTable(): void {
    const [head, rule, ...rows] = this.table;
    this.table = [];
    if (rule === undefined || this.isLeftOut() || !isOfLeftovers(cellsOf(head))) return;
    for (const row of rows) {
      const [place, ...reason] = cellsOf(row);
      if (!NOTHING_TO_FIX.test(row)) this.add(place, reason.filter((cell) => cell !== "").join(" | "));
    }
  }

  private close(): void {
    if (this.open !== null) this.add(this.open.place, this.open.lines.join(" "));
    this.open = null;
  }

  private add(place: string, reason: string): void {
    const leftover = { place: oneLine(place).replace(/[.:]+$/, "").slice(0, PLACE_CHARS), reason: oneLine(reason).slice(0, REASON_CHARS) };
    if (leftover.place !== "" && leftover.reason !== "" && !NOTHING_TO_FIX.test(leftover.reason)) this.found.push(leftover);
  }
}

/** Whether a table with these column `headings` lists leftovers: one after the first asks for a reason, and none names a fault put in on purpose. */
const isOfLeftovers = (headings: readonly string[]): boolean => headings.slice(1).some((heading) => REASON_COLUMN.test(heading)) && headings.every((heading) => !FAULT_COLUMN.test(heading));

/** The cells of one table `row`, a `\|` being a pipe within a cell. */
const cellsOf = (row: string): string[] => row.replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((cell) => oneLine(cell.replaceAll(String.raw`\|`, "|")));

/** `text` as one line of data: no control character, no markup of emphasis or code, every run of space one space. */
export function oneLine(text: string): string {
  return text.replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1").replaceAll(/[\p{Cc}\p{Cf}\s]+/gu, " ").replaceAll(/\*\*|`/g, "").trim();
}
