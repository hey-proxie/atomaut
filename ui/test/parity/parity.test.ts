import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { UI_ROOT } from "../site.ts";
import type { Row } from "./parity.types.ts";

const REPO = join(UI_ROOT, "..");
const PARITY = join(REPO, "docs", "design", "atomaut", "PARITY.md");

const COLUMNS = ["Feature", "In ui.html", "Atomaut page", "Ticket", "Board or pattern"] as const;

/** One table of a Markdown text: its header line and the lines below it, which begin with `|`. */
const TABLE = /^\|.*(?:\n\|.*)*/gm;

/**
 * The feature rows of a PARITY.md: the rows of every table whose header begins with Feature.
 * @param markdown the text of PARITY.md
 */
export function featureRows(markdown: string): Row[] {
  return markdown.matchAll(TABLE).flatMap((table) => featureRowsOf(table[0], markdown.slice(0, table.index).split("\n").length)).toArray();
}

/**
 * The feature rows of one table, with the line each is on.
 * @param table the table's lines, its header first
 * @param headerLine the line the header is on in PARITY.md
 */
function featureRowsOf(table: string, headerLine: number): Row[] {
  const [header, ...rest] = table.split("\n");
  const headerCells = cellsOf(header);
  if (headerCells[0] !== "Feature" || headerCells.length !== COLUMNS.length) return [];
  return rest
    .map((text, offset) => ({ cells: cellsOf(text), line: headerLine + 1 + offset }))
    .filter(({ cells }) => cells.some((cell) => !/^-+$/.test(cell)));
}

/**
 * The cells of one table line.
 * @param text the line, with its bars
 */
const cellsOf = (text: string): string[] => text.split("|").slice(1, -1).map((cell) => cell.trim());

/** A designed row's last cell: `designed: ` and one or more Markdown links to its captures, separated by commas. */
const DESIGNED = /^designed: \[[^\]]+\]\([^)\s]+\)(, \[[^\]]+\]\([^)\s]+\))*$/;

/**
 * Whether a last cell says where the feature's look comes from: an Atomaut board, or `designed:` and its captures. A `pattern: <words>` cell, a feature kept for drawing later, is refused.
 * @param board the row's last cell
 */
const hasKnownLookSource = (board: string): boolean => /^Atomaut[A-Za-z]+$/.test(board) || DESIGNED.test(board);

/**
 * The 390px capture beside a 1440px one: the same name with `390x844`. PURE.
 * @param link a capture's link, as written in the row
 */
export const phoneCaptureOf = (link: string): string => link.replace(/-1440x900\.png$/, "-390x844.png");

/**
 * The captures a `designed:` last cell links to, as written (relative to PARITY.md). Empty for a board, or for anything else. PURE.
 * @param board the row's last cell
 */
export function capturesOf(board: string): string[] {
  if (!DESIGNED.test(board)) return [];
  return board.matchAll(/\]\(([^)\s]+)\)/g).map((match) => match[1]).toArray();
}

/**
 * What is wrong with a row whose cells are `cells`, as a row at line 1.
 * @param cells the cells of the row, in column order
 */
const problemsAt = (cells: readonly string[]): string[] => problemsOf({ cells, line: 1 });

/**
 * What is wrong with a row, naming it, or nothing.
 * @param row the row to check
 * @param row.cells its cells, in column order
 * @param row.line the line it is on in PARITY.md
 */
export function problemsOf({ cells, line }: Row): string[] {
  const named = `row at line ${line} (${cells[0] ?? ""})`;
  if (cells.length !== COLUMNS.length) return [`${named} has ${cells.length} cells, not ${COLUMNS.length}`];
  const empty = COLUMNS.filter((_, index) => cells[index] === "").map((column) => `${named} has an empty ${column}`);
  const ticket = cells[3];
  const board = cells[4];
  const problems = [...empty];
  if (ticket !== "" && !/^A11-\d+$/.test(ticket)) problems.push(`${named} has a Ticket that is not a ticket key: ${ticket}`);
  if (board !== "" && !hasKnownLookSource(board)) {
    problems.push(`${named} has a Board or pattern that is neither an Atomaut board nor "designed: [capture](path)": ${board}`);
  }
  return problems;
}

const CAPTURES = join(UI_ROOT, "captures");

/**
 * What is wrong with one link of a designed row, naming the row, or null when the link is a 1440x900 PNG in ui/captures/ with its 390x844 capture beside it.
 * @param link the link, as written in the row
 * @param named the row, as the failure names it
 */
function linkProblemOf(link: string, named: string): string | null {
  const file = resolve(dirname(PARITY), link);
  const inCaptures = !relative(CAPTURES, file).startsWith("..") && file.endsWith(".png");
  if (!inCaptures || !existsSync(file)) return `${named} links ${link}, which is no PNG in ui/captures/`;
  if (phoneCaptureOf(link) === link) return `${named} links ${link}, which is not a 1440x900 capture`;
  return existsSync(resolve(dirname(PARITY), phoneCaptureOf(link))) ? null : `${named} links ${link}, which has no 390x844 capture beside it`;
}

const rows = featureRows(readFileSync(PARITY, "utf8"));

describe("PARITY.md rows", () => {
  it("lists a good many features, in the eight areas", () => {
    expect(rows.length).toBeGreaterThan(100);
    const headings = readFileSync(PARITY, "utf8").split("\n").filter((line) => /^## \d\. /.test(line));
    expect(headings).toHaveLength(8);
  });

  it("gives every feature row a feature, an ui.html source, an Atomaut page, a ticket key, and a board or its designed captures", () => {
    expect(rows.flatMap(problemsOf)).toEqual([]);
  });
});

const DESIGNED_BY_A11_446 = 38;

describe("PARITY.md's designed rows (A11-446)", () => {
  const designed = rows.filter(({ cells }) => capturesOf(cells[4] ?? "").length > 0);

  it("link each capture to a 1440x900 PNG in ui/captures/ that is there, with its 390x844 capture beside it", () => {
    const missing = designed.flatMap(({ cells, line }) =>
      capturesOf(cells[4]).map((link) => linkProblemOf(link, `row at line ${line} (${cells[0]})`)).filter((problem) => problem !== null),
    );
    expect(missing).toEqual([]);
  });

  it("design herdr not opening and the Claude plugins tab, so neither is a pattern row", () => {
    const undesigned = [/herdr does not open/, /Claude plugins tab/].filter((words) => rows.every(({ cells }) => !(words.test(cells[0]) && capturesOf(cells[4]).length > 0)));
    expect(undesigned.map((words) => words.source)).toEqual([]);
  });

  it("leaves no pattern row: every feature the boards do not draw is designed and captured", () => {
    expect(rows.filter(({ cells }) => (cells[4] ?? "").startsWith("pattern:")).map(({ cells }) => cells[0])).toEqual([]);
    expect(designed.length).toBeGreaterThanOrEqual(DESIGNED_BY_A11_446);
  });
});

describe("the checks on a row", () => {
  const good = ["A feature", "`#id`", "`/runs`, below the list", "A11-220", "designed: [banner](../../../ui/captures/a/banner-1440x900.png)"];

  it("passes a row with every cell", () => {
    expect(problemsAt(good)).toEqual([]);
    expect(problemsAt([...good.slice(0, 4), "AtomautRuns"])).toEqual([]);
  });

  it("fails a row with no Atomaut page, and names it", () => {
    expect(problemsAt([good[0], good[1], "", good[3], good[4]])).toEqual(["row at line 1 (A feature) has an empty Atomaut page"]);
  });

  it("fails a row with no ticket, a ticket that is not a key, or a last cell that is neither a board nor designed, a pattern among them", () => {
    expect(problemsAt([...good.slice(0, 3), "", good[4]])).toEqual(["row at line 1 (A feature) has an empty Ticket"]);
    expect(problemsAt([...good.slice(0, 3), "soon", good[4]])).toHaveLength(1);
    expect(problemsAt([...good.slice(0, 4), "a banner"])).toHaveLength(1);
    expect(problemsAt([...good.slice(0, 4), "pattern:"])).toHaveLength(1);
    expect(problemsAt([...good.slice(0, 4), "pattern: status banner"])).toHaveLength(1);
  });

  it("passes a designed row that links its captures, and reads the links", () => {
    const designed = "designed: [one](../../../ui/captures/a/one-1440x900.png), [two](../../../ui/captures/a/two-1440x900.png)";
    expect(problemsAt([...good.slice(0, 4), designed])).toEqual([]);
    expect(capturesOf(designed)).toEqual(["../../../ui/captures/a/one-1440x900.png", "../../../ui/captures/a/two-1440x900.png"]);
    expect(capturesOf("pattern: status banner")).toEqual([]);
    expect(phoneCaptureOf("../../../ui/captures/a/one-1440x900.png")).toBe("../../../ui/captures/a/one-390x844.png");
    expect(phoneCaptureOf("../../../ui/captures/a/one-390x844.png")).toBe("../../../ui/captures/a/one-390x844.png");
  });

  it("fails a designed row that links nothing", () => {
    expect(problemsAt([...good.slice(0, 4), "designed: the banner"])).toHaveLength(1);
    expect(problemsAt([...good.slice(0, 4), "designed:"])).toHaveLength(1);
  });

  it("fails a row with a cell too few", () => {
    expect(problemsAt(good.slice(0, 4))).toHaveLength(1);
  });

  it("reads only the tables that begin with Feature", () => {
    const text = ["| Column | Says |", "| --- | --- |", "| Feature | What |", "", "| Feature | In `ui.html` | Atomaut page | Ticket | Board or pattern |", "| --- | --- | --- | --- | --- |", `| ${good.join(" | ")} |`].join("\n");
    expect(featureRows(text).map(({ cells }) => cells[0])).toEqual(["A feature"]);
  });
});
