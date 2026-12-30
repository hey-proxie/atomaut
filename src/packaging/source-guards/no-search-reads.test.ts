/**
 * A read the limit refused is not asked again by any other list read of the tick.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { fetchReadyIssueNumbers } from "../../board-snapshot/ready-rows/ready-issue-numbers.ts";
import { mergedPrsInWindow } from "../../close-rows-sweep/merged-pull-window.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { lookupClaimedRegions } from "../../row-claim/overlap/file-overlap-rule/region-reads.ts";
import { readClosedRows } from "../../trace/reports/haiku-tier-report-program/closed-rows.ts";
import type { AskedRead, HeldRow, MergedRecorder } from "./no-search-reads.types.ts";

const TRACKER = "a11ign/a11ign";
const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** A module's text, and for a module that a move left beside its folder (`src/dora/` stayed at `src/` when `dora.ts` moved), that folder's text too. */
const SIBLING_FOLDERS: Record<string, string> = { "readings/dora.ts": "dora", "queue/ready-label-audit.ts": "ready-label-audit", "readings/sweep-window.ts": "readings/sweep-window", "decisions/provider-low-confidence.ts": "decisions/provider-low-confidence-program", "trace/reports/haiku-tier-report.ts": "trace/reports/haiku-tier-report-program" };
const sourceOf = (file: string): string => {
  const folder = SIBLING_FOLDERS[file];
  if (folder === undefined) return moduleSource(file);
  const siblings = readdirSync(join(SRC, folder), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).toSorted(compareCodeUnits);
  return [moduleSource(file), ...siblings.map((f) => readFileSync(join(SRC, folder, f), "utf8"))].join("\n");
};
const LIMIT_TEXT = "GraphQL: API rate limit already exceeded for installation ID 170075049";

/**
 * The fake code host holding `rows` as the tracker's rows (a held row is open and `in-progress`, with a Region block and a blocker), installed for the case.
 *
 * @param held the rows the tracker holds: each a number, the file it holds and its labels
 */
function trackerHolding(...held: HeldRow[]) {
  const host = createFakeCodeHost();
  for (const { number, file, labels = ["in-progress"] } of held) {
    host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number, { labels, body: `## Region\n\n\`\`\`\n${file}\n\`\`\`\n`, blockedBy: [number + 1] }));
  }
  substituteCodeHost(host);
  return host.rowsWorld;
}
const ROOT = new Set(["src"]);
afterEach(() => forgetActivation());

test("POSITIVE CONTROL: the claim reads who holds what from the code host's rows -- the file each holds and what blocks it (that the read is no search is the plugin's: rows-by-label.test.ts)", () => {
  trackerHolding({ number: 5032, file: "src/work-gate.ts" }, { number: 948, file: "src/queue/queue-table.ts" }, { number: 77, file: "src/other.ts", labels: ["ready"] });
  const regions = lookupClaimedRegions({ repo: TRACKER, rootFiles: ROOT });
  assert.deepEqual(regions, [
    { number: 5032, files: ["src/work-gate.ts"], blockedBy: [5033] },
    { number: 948, files: ["src/queue/queue-table.ts"], blockedBy: [949] },
  ], "the rows that hold a claim, and not the one that is only ready");
});

test("NEGATIVE CONTROL: a read that fails is `null`, never `[]` -- and a tracker nobody holds a file in is `[]`, a different value", () => {
  const world = trackerHolding({ number: 1, file: "src/a.ts" });
  world.failures.set("readClaimedRows", new Error("gh: 502"));
  assert.equal(lookupClaimedRegions({ repo: TRACKER, rootFiles: ROOT }), null, "a refused read is inconclusive");
  world.failures.set("readClaimedRows", new Error(LIMIT_TEXT));
  assert.equal(lookupClaimedRegions({ repo: TRACKER, rootFiles: ROOT }), null, "and a refusal for a limit too");
  world.failures.delete("readClaimedRows");
  world.rows.clear();
  assert.deepEqual(lookupClaimedRegions({ repo: TRACKER, rootFiles: ROOT }), [], "control: nobody holding a file IS `[]` when the read succeeded -- the two answers are different values");
});

/**
 * The flags `gh issue list` and `gh pr list` turn into a SEARCH. A GitHub search has its own allowance, separate from and far smaller than the GraphQL points, so a list that uses one can exhaust it and refuse every claim.
 * `--author` and `--assignee` are searches as well, and no read here needs them.
 */
const SEARCH_FLAGS = new Set(["--label", "-l", "--search", "-S", "--author", "-A", "--assignee", "-a"]);

/**
 * A file that lists nothing with a flag stays walked, so the first flag added is seen.
 */
const COVERED = [
  "row-claim.ts", "readings/sweep-window.ts", "row-file.ts",
  "queue/ready-label-audit.ts", "board/board-snapshot.ts", "board/board-data.ts", "close-rows-sweep.ts", "close-rows-for-merged-pr.ts", "readings/dora.ts",
  "decisions/provider-low-confidence.ts", "messaging/watch.ts", "messaging/replies/gh-reader.ts", "trace/reports/haiku-tier-report.ts",
  ...readdirSync(join(SRC, "work-gate"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `work-gate/${f}`),
  ...readdirSync(join(SRC, "row-claim"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `row-claim/${f}`),
  ...readdirSync(join(SRC, "ready-label-audit"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `ready-label-audit/${f}`),
  ...readdirSync(join(SRC, "board-data"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `board-data/${f}`),
  ...readdirSync(join(SRC, "board-snapshot"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `board-snapshot/${f}`),
  ...readdirSync(join(SRC, "dora"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `dora/${f}`),
  ...readdirSync(join(SRC, "readings", "dora"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `readings/dora/${f}`),
  ...readdirSync(join(SRC, "ticket-port"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `ticket-port/${f}`),
];

test("NEGATIVE CONTROL (source): no file the claim or the gate reads through builds a list argv carrying `--label` or `--search`", () => {
  assert.ok(COVERED.includes("row-claim/overlap/file-overlap-rule.ts") && COVERED.includes("ticket-port/rows-by-label.ts"),
    "the walk sees the files this row converted: an empty walk would pass for the wrong reason");
  assert.ok(["queue/ready-label-audit.ts", "work-gate/vocabulary.ts", "readings/dora/scope-measures.ts"].every((file) => COVERED.includes(file)), "and the files of `work-gate/` (#5050)");
  for (const file of COVERED) assert.deepEqual(searchBackedLists(sourceOf(file)), [], `${file} lists rows through a SEARCH`);
});

/** The GitHub plugin's rows hold the argv the walk above cannot see, since `ticket-port/` delegates to them. */
const PLUGIN_ROWS = join(SRC, "..", "plugins", "github", "rows");

test("NEGATIVE CONTROL (source, A11-160): no reader the plugin holds for row mode builds a list argv carrying `--label` or `--search`", () => {
  const files = readdirSync(PLUGIN_ROWS, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  assert.ok(files.includes("row-lifecycle/rows-by-label.ts") && files.includes("row-lifecycle/rows-since.ts"), "the walk sees the two connection readers: an empty walk would pass for the wrong reason");
  for (const file of files) {
    const text = readFileSync(join(PLUGIN_ROWS, file), "utf8");
    assert.deepEqual(searchBackedLists(text), [], `plugins/github/rows/${file} lists rows through a SEARCH`);
  }
});

test("POSITIVE CONTROL (source, #5074): `row-file.ts` is walked, and it still lists rows -- with a plain list, which is no search", () => {
  assert.ok(COVERED.includes("row-file.ts"), "the walk sees the file this row converted");
  const asked: Record<string, AskedRead> = {
    "row-file/issue-body-and-region-checks/same-title-rows.ts": { by: "newestOpenRowsText", call: /newestOpenRowsText\(/, in: "row-lifecycle/filing-rows.ts" },
  };
  for (const [file, { by, call, in: plugin }] of Object.entries(asked)) {
    assert.match(sourceOf(file), call, `${file} asks the code host for its list by name (${by})`);
    assert.match(readFileSync(join(PLUGIN_ROWS, plugin), "utf8"), /\["issue", "list", /, `${plugin} still names an \`issue list\`, so the guard is looking at a file that lists`);
  }
});

test("POSITIVE CONTROL (source, #5050): the plugin's open-list read is SEEN -- it still names `issue list`, so the walk is reading a file that lists", () => {
  assert.match(readFileSync(join(PLUGIN_ROWS, "pulls/gate-pull-reads/rows-and-labels.ts"), "utf8"), /\["issue", "list", "--state", "open", "--limit"/, "the whole open list is still an `issue list` (it is no search), so the guard is looking at real list calls");
});

test("POSITIVE CONTROL (source): the guard sees a fixture that lists with `--label` or `--search`, and passes one that does not", () => {
  const label = `export const read = (run) => run(["issue", "list", "--repo", r, "--state", "open", "--label", "in-progress", "--json", "number"]);\n`;
  const search = `const read = (run) => run(["pr", "list", "--search", "merged:>=2026-10-01"]);\n`;
  assert.deepEqual(searchBackedLists(label), ['issue list --label (line 1)']);
  assert.deepEqual(searchBackedLists(search), ['pr list --search (line 1)']);
  assert.deepEqual(searchBackedLists(`const read = (run) => run(["pr", "list", "--author", "app/a11ign", "--json", "number"]);\n`), ['pr list --author (line 1)'],
    "#5050: an author filter on a list is a search too");
  assert.deepEqual(searchBackedLists(`const read = (run) => run(["issue", "list", "--repo", r, "--state", "open", "--json", "number"]);\n`), [], "a plain list is not a search");
  assert.deepEqual(searchBackedLists(`const make = (run) => run(["issue", "create", "--title", t, "--label", "shared-failure"]);\n`), [],
    "and a label on a WRITE is not a read: the guard names the list shape, not the flag");
});

/**
 * The files that read rows outside the gate, other than `row-file.ts`. `fleet-gated-nightly.ts` lists through `work-gate.ts`'s selector and is its own row, so it is not here.
 */
const NINE = ["queue/ready-label-audit.ts", "board-snapshot/ready-rows/ready-issue-numbers.ts", "board-data/conflict-metrics/pull-windows.ts", "close-rows-sweep.ts", "close-rows-for-merged-pr.ts",
  "readings/dora.ts", "decisions/provider-low-confidence.ts", "messaging/replies/gh-reader.ts", "trace/reports/haiku-tier-report.ts"];

/**
 * A file reads through the connection readers when it imports them, or when it asks the code host's rows, whose reads by label and by window are those readers.
 */
const CONNECTION_IMPORT = /from "(?:\.\.?\/)+(?:ticket-port\/rows-(?:by-label|since)|plugins\/rows)\.ts"/;
const isReadingThroughConnections = (source: string): boolean => CONNECTION_IMPORT.test(source);

/**
 * Asserts that `file` lists nothing through a search, and that a `--label` list appended to it is seen.
 * @param file the file of the nine to check
 */
function assertLabelListIsSeen(file: string): void {
  const source = sourceOf(file);
  assert.deepEqual(searchBackedLists(source), [], `${file} lists nothing through a search today`);
  const mutated = `${source}\nexport const regress = (run) => run(["issue", "list", "--repo", r, "--state", "open", "--label", "ready", "--json", "number"]);\n`;
  assert.equal(searchBackedLists(mutated).length, 1, `${file} with a \`--label\` list appended turns the guard red`);
}

/**
 * The call-shaped array literals that LIST rows with a search-backed flag: `["issue", "list", ..., "--label", ...]`.
 *
 * @param source the TypeScript source to read
 */
function searchBackedLists(source: string): string[] {
  const file = ts.createSourceFile("x.ts", source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isArrayLiteralExpression(node)) {
      const line = searchListLine(node, file);
      if (line !== null) found.push(line);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function searchListLine(node: ts.ArrayLiteralExpression, file: ts.SourceFile): string | null {
  const strings = node.elements.map(literalText);
  const isLists = (strings[0] === "issue" || strings[0] === "pr") && strings[1] === "list";
  const flags = strings.filter((s) => s !== null && SEARCH_FLAGS.has(s));
  if (!isLists || flags.length === 0) return null;
  return `${strings[0]} list ${flags.join(" ")} (line ${file.getLineAndCharacterOfPosition(node.getStart()).line + 1})`;
}

/**
 * The literal text of a string node, or null for any other node.
 * @param node the node to read
 */
function literalText(node: ts.Node | undefined): string | null {
  return node !== undefined && ts.isStringLiteralLike(node) ? node.text : null;
}

/**
 * Asserts that `file` reads through a connection reader, and that the marker stops passing once its import is removed.
 * @param file the file of the nine to check
 */
function assertReadsThroughConnection(file: string): void {
  const source = sourceOf(file);
  assert.ok(isReadingThroughConnections(source), `${file} reads through ticket-port/rows-by-label.ts or rows-since.ts, or asks the code host's rows`);
  const without = source.replaceAll(/^import .*(?:ticket-port\/rows-(?:by-label|since)|plugins\/rows)\.ts.*$/gm, "");
  assert.equal(isReadingThroughConnections(without), false, `the marker notices the import gone from ${file}: it is not a marker that passes whatever is there`);
}

test("POSITIVE CONTROL (source, #5076): the nine are walked, and each reads through a connection reader -- the marker is tested with the import there and with it removed", () => {
  assert.ok(NINE.every((file) => COVERED.includes(file)), "the guard walks all nine");
  assert.equal(new Set(NINE).size, 9, "nine distinct files: an empty or short list would pass for the wrong reason");
  for (const file of NINE) assertReadsThroughConnection(file);
});

test("NEGATIVE CONTROL (source, #5076): a `--label` or `--search` list added to any of the nine is SEEN by the walk", () => {
  for (const file of NINE) assertLabelListIsSeen(file);
});

const SINCE_ISO = "2026-10-11T10:00:00.000Z";
const SINCE_MS = Date.parse(SINCE_ISO);
const ago = (minutes: number): string => new Date(SINCE_MS + minutes * 60_000).toISOString();

test("POSITIVE CONTROL: the readers of a window and of a label answer from the code host's rows (that none is a search is the plugin's: rows-by-label.test.ts, rows-since-windows.test.ts)", () => {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  const merged = (number: number, mergedAt: string, updatedAt: string) => fakePull(world, number, { merged: true, mergedAt, updatedAt, createdAt: mergedAt });
  merged(3, ago(30), ago(31));
  merged(2, ago(-90), ago(20));
  merged(1, ago(-300), ago(-299));
  for (const number of [1, 2, 3]) world.rows.set(number, fakeRow(world, number, { labels: ["ready"], comments: [] }));
  world.rows.set(9, fakeRow(world, 9, { state: "CLOSED", closedAt: ago(10), updatedAt: ago(10), labels: ["tier:haiku"] }));
  substituteCodeHost(host);
  assertWindowAndLabelReadersAnswer(merged);
});

/**
 * Asserts what the window and label readers answer from the substituted code host, then forgets the substitution.
 * @param merged records a merged pull request of the fake code host, given its number and its merge and update times
 */
function assertWindowAndLabelReadersAnswer(merged: MergedRecorder): void {
  try {
    assertClosedAndMergedRowsAnswer();
    assertBoardAndSweepRowsAnswer(merged);
  } finally {
    forgetActivation();
  }
}

function assertClosedAndMergedRowsAnswer(): void {
  assert.deepEqual(readClosedRows(SINCE_MS, SINCE_MS + 3_600_000).map((row) => [row.number, row.haiku]), [[9, true]], "the haiku report's closed rows answered: the row closed inside its window");
  assert.deepEqual(readClosedRows(SINCE_MS + 7_200_000, SINCE_MS + 10_800_000), [], "control: none was closed in a later window");
}

function assertBoardAndSweepRowsAnswer(merged: MergedRecorder): void {
  assert.deepEqual(fetchReadyIssueNumbers(), [3, 2, 1], "the board snapshot's ready list answered");
  const recently = new Date(Date.now() - 10 * 60_000).toISOString();
  merged(4, recently, recently);
  assert.deepEqual(mergedPrsInWindow("a11ign/a11ign", 45).map((pr) => pr.number), [4], "the sweep's window read answered");
}
