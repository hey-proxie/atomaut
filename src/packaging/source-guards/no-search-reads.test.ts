// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GH_READS -- #5050. Importing anything from `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`), and this file never lets it run: every reader answers from the fake code host's rows (or, in the two fold cases, from an injected `run`), and the source guard reads files and spawns nothing.
/**
 * A read the limit refused is not asked again by any other list read of the tick.
 */
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { AskedRead, BatchCall, GateRead, HeldRow, MergedRecorder, NumberedItem } from "./no-search-reads.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { lookupClaimedRegions } from "../../row-claim/file-overlap-rule.ts";
import { readChairmanBlocked } from "../../work-gate/causes/rows-chairman.ts";
import { readClaimedRowComments, readPromotableRows, readReadyRows } from "../../work-gate/reads.ts";
import { readClosedAnswerRows } from "../../work-gate/causes/rows-answers.ts";
import { readClosedClaimLabelRows } from "../../work-gate/causes/rows-claims-closed.ts";
import { readRecentlyClosed } from "../../work-gate/causes/rows-blocker-cleared.ts";
import { readTrackerLanes } from "../../work-gate/tick.ts";
import { fetchReadyIssueNumbers } from "../../board/board-snapshot.ts";
import { ghReadyReader } from "../../untiered-ready-rows.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { mergedPrsInWindow } from "../../close-rows-sweep.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { readClosedRows } from "../../trace/reports/haiku-tier-report-program.ts";
import { readMergedSince } from "../../org-retro/retro-window-and-journal-patterns.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";

const TRACKER = "a11ign/a11ign";
const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** A module's text, and for a module that a move left beside its folder (`src/dora/` stayed at `src/` when `dora.ts` moved), that folder's text too. */
const SIBLING_FOLDERS: Record<string, string> = { "readings/dora.ts": "dora", "queue/ready-label-audit.ts": "ready-label-audit" };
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
 * The other two gate files list nothing with a flag, and stay walked so the first one added is seen.
 * `fleet-gated-nightly.ts` lists through `work-gate.ts`'s selector and is its own row, so it is not listed here.
 */
const COVERED = [
  "row-claim.ts", "readings/sweep-window.ts", "ci/ci-failure-class.ts",
  "work-gate.ts", "queue/queue-table.ts", "work-tick-program.ts",
  "wake.ts", "row-file.ts",
  "queue/ready-label-audit.ts", "untiered-ready-rows.ts", "board/board-snapshot.ts", "board/board-data.ts", "close-rows-sweep.ts", "close-rows-for-merged-pr.ts", "failures/hand-fix-ledger.ts", "readings/dora.ts",
  "org-retro.ts", "decisions/provider-low-confidence.ts", "messaging/watch.ts", "messaging/replies/gh-reader.ts", "trace/reports/haiku-tier-report.ts",
  ...readdirSync(join(SRC, "work-gate"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `work-gate/${f}`),
  ...readdirSync(join(SRC, "row-claim"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `row-claim/${f}`),
  ...readdirSync(join(SRC, "ready-label-audit"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `ready-label-audit/${f}`),
  ...readdirSync(join(SRC, "dora"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `dora/${f}`),
  ...readdirSync(join(SRC, "ticket-port"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `ticket-port/${f}`),
];

test("NEGATIVE CONTROL (source): no file the claim or the gate reads through builds a list argv carrying `--label` or `--search`", () => {
  assert.ok(COVERED.includes("row-claim/file-overlap-rule.ts") && COVERED.includes("ticket-port/rows-by-label.ts"),
    "the walk sees the files this row converted: an empty walk would pass for the wrong reason");
  assert.ok(["work-gate.ts", "queue/queue-table.ts", "work-tick-program.ts", "work-gate/org-health.ts"].every((file) => COVERED.includes(file)), "and the gate's own files (#5050)");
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

test("POSITIVE CONTROL (source, #5074): `wake.ts` and `row-file.ts` are walked, and each still lists rows -- with a plain list, which is no search", () => {
  assert.ok(COVERED.includes("wake.ts") && COVERED.includes("row-file.ts"), "the walk sees the two files this row converted");
  const asked: Record<string, AskedRead> = {
    "wake/merge-queue-wait.ts": { by: "openRowsOf", call: /rows\(\)\.openRowsOf\(/, in: "pulls/gate-pull-reads.ts" },
    "row-file/issue-body-and-region-checks.ts": { by: "newestOpenRowsText", call: /newestOpenRowsText\(/, in: "row-lifecycle/filing-rows.ts" },
  };
  for (const [file, { by, call, in: plugin }] of Object.entries(asked)) {
    assert.match(sourceOf(file), call, `${file} asks the code host for its list by name (${by})`);
    assert.match(readFileSync(join(PLUGIN_ROWS, plugin), "utf8"), /\["issue", "list", /, `${plugin} still names an \`issue list\`, so the guard is looking at a file that lists`);
  }
});

test("POSITIVE CONTROL (source, #5050): the gate's list reads are SEEN by the walk -- `work-gate.ts` still names `issue list`, so the walk is reading a file that lists", () => {
  const gate = workGateSource();
  assert.match(readFileSync(join(PLUGIN_ROWS, "pulls/gate-pull-reads.ts"), "utf8"), /\["issue", "list", "--state", "open", "--limit"/, "the whole open list is still an `issue list` (it is no search), so the guard is looking at real list calls");
  assert.match(gate, /rows\(\)\.openRowsOf\(/, "and the gate asks the code host for it by name");
  assert.doesNotMatch(gate, /"--label", (?:CHAIRMAN|BACKLOG|READY|CLAIM)_LABEL/, "and the four label lists it used to build are gone");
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
 * The `run` a gate reader is handed when the code host acts on its own rows: a call to it would be a call to a `gh` nobody has.
 *
 * @param commandArguments the command the reader tried to run
 */
const noGh = (commandArguments: string[]): string => { throw new Error(`no gh is run here: ${commandArguments.join(" ")}`); };

/** The gate's readers, each with the one call it makes, so a test can drive them all through one code host. */
const GATE_READS: GateRead[] = [
  { name: "readChairmanBlocked", read: () => readChairmanBlocked(noGh) },
  { name: "readPromotableRows", read: () => readPromotableRows(noGh) },
  { name: "readReadyRows", read: () => readReadyRows(noGh) },
  { name: "readClaimedRowComments", read: () => readClaimedRowComments(noGh, TRACKER) },
  { name: "readClosedClaimLabelRows", read: () => readClosedClaimLabelRows((commandArguments) => noGh(commandArguments), [undefined]).rows },
  { name: "readClosedAnswerRows", read: () => readClosedAnswerRows(noGh) },
  { name: "readRecentlyClosed", read: () => readRecentlyClosed(noGh) },
];

test("POSITIVE CONTROL: every list the gate reads answers from the code host's rows (that none is a search is the plugin's: rows-by-label.test.ts)", () => {
  trackerOfTheGate();
  for (const { name, read } of GATE_READS) assert.notEqual(read(), null, `${name} answered`);
  assert.deepEqual((readReadyRows(noGh) ?? []).map((row) => row.number), [7], "the ready list is the open rows carrying `ready`");
  assert.deepEqual((readClaimedRowComments(noGh, TRACKER) ?? []).map((row) => row.number), [7], "and the claimed rows' comments are those of the open rows carrying the claim label");
});

test("NEGATIVE CONTROL: a gate list read that FAILS is `null`, never `[]` -- for every reader", () => {
  for (const reader of GATE_READS) assertFailedReadIsNull(reader);
});

/**
 * Fails the tracker's reads and asserts that the reader answers null, never an empty list.
 * @param reader the gate read to fail, with its name
 * @param reader.name the name of the read, named in a failure
 * @param reader.read the gate read to call
 */
function assertFailedReadIsNull({ name, read }: GateRead): void {
  const world = trackerOfTheGate();
  for (const operation of ["readRowsByLabel", "closedRowsCarryingLabels", "labelNamesWithPrefix", "recentlyClosedRowsOf", "closedClaimedRowsOf"]) world.failures.set(operation, new Error("gh: 502"));
  assert.equal(read(), null, `${name} answers null for a failed read`);
}

/** The tracker as the gate reads it: an open row on every lane it lists, and a closed row carrying a claim label and an answer label. */
function trackerOfTheGate() {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.rows.set(7, fakeRow(world, 7, { labels: ["ready", "backlog", "needs:chairman", "in-progress"] }));
  world.rows.set(3, fakeRow(world, 3, { state: "CLOSED", closedAt: "2026-10-11T10:00:00Z", labels: ["in-progress", "answer:ceo"] }));
  substituteCodeHost(host);
  return world;
}

/**
 * A backlog row as the open list gives it (`gh issue list --json`).
 *
 * @param number the row's number
 */
const backlogRow = (number: number) => ({ number, title: `row ${number}`, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-02T00:00:00Z", body: "", milestone: null,
  labels: [{ name: "backlog" }], blockedBy: { nodes: [] }, subIssuesSummary: { total: 0, completed: 0 } });

/**
 * A GitHub that answers the whole open list and the by-label connection (paged, 100 a page), and counts the by-label reads it was SENT.
 * The fold is reached only by feeding it GitHub's wire format, since the fake code host's reads carry no argument list to fold.
 *
 * @param count how many backlog rows the tracker holds
 */
function trackerWithBacklog(count: number) {
  const open = Array.from({ length: count }, (_, at) => backlogRow(count - at));
  const sent: string[][] = [];
  const answer = (commandArguments: string[]): string => {
    if (commandArguments[0] === "issue" && commandArguments[1] === "list") return JSON.stringify(open);
    const asked = readsRowsByLabel(commandArguments);
    if (asked === null) throw new Error(`unexpected call: ${commandArguments.join(" ")}`);
    sent.push(commandArguments);
    if (asked.label !== "backlog") return connectionOf([]);
    const after = commandArguments.find((argument) => argument.startsWith("after="));
    const page = after === undefined ? open.slice(0, 100) : open.slice(100);
    return connectionOf(page, { hasNextPage: after === undefined && open.length > 100 });
  };
  const run = (commandArguments: string[]): string => answer(commandArguments);
  const batch = (calls: BatchCall[]) => calls.map(({ args }) => ({ stdout: answer(args) }));
  return { run, batch, sent };
}

test("the fold answers a label from the open list when it fits ONE page of the connection: the by-label read is not sent (POSITIVE CONTROL)", () => {
  const { run, batch, sent } = trackerWithBacklog(40);
  const lanes = readTrackerLanes(run, batch as never);
  assert.equal(lanes.promotableRows?.length, 40, "all forty backlog rows came back");
  assert.deepEqual(sent.filter((commandArguments) => readsRowsByLabel(commandArguments)?.label === "backlog"), [], "and the connection was never asked: they were made from the open list");
});

test("a label with MORE rows than one page of the connection is NOT answered from the open list: it is asked, and no row past the first page is lost", () => {
  const { run, batch, sent } = trackerWithBacklog(150);
  const lanes = readTrackerLanes(run, batch as never);
  assert.equal(lanes.promotableRows?.length, 150, "the hundred and fifty rows: a first page folded and called whole would have returned 100");
  assert.ok(sent.some((commandArguments) => readsRowsByLabel(commandArguments)?.label === "backlog"), "the connection WAS asked, because the open list cannot say there is no second page");
});

/**
 * The files that read rows outside the gate, other than `wake.ts` and `row-file.ts`. `fleet-gated-nightly.ts` lists through `work-gate.ts`'s selector and is its own row, so it is not here.
 */
const TWELVE = ["queue/ready-label-audit.ts", "untiered-ready-rows.ts", "board/board-snapshot.ts", "board/board-data.ts", "close-rows-sweep.ts", "close-rows-for-merged-pr.ts", "failures/hand-fix-ledger.ts",
  "readings/dora.ts", "org-retro.ts", "decisions/provider-low-confidence.ts", "messaging/replies/gh-reader.ts", "trace/reports/haiku-tier-report.ts"];

/**
 * A file reads through the connection readers when it imports them, or when it asks the code host's rows, whose reads by label and by window are those readers.
 */
const CONNECTION_IMPORT = /from "(?:\.\.?\/)+(?:ticket-port\/rows-(?:by-label|since)|plugins\/rows)\.ts"/;
const isReadingThroughConnections = (source: string): boolean => CONNECTION_IMPORT.test(source);

/**
 * Asserts that `file` lists nothing through a search, and that a `--label` list appended to it is seen.
 * @param file the file of the twelve to check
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
 * @param file the file of the twelve to check
 */
function assertReadsThroughConnection(file: string): void {
  const source = sourceOf(file);
  assert.ok(isReadingThroughConnections(source), `${file} reads through ticket-port/rows-by-label.ts or rows-since.ts, or asks the code host's rows`);
  const without = source.replaceAll(/^import .*(?:ticket-port\/rows-(?:by-label|since)|plugins\/rows)\.ts.*$/gm, "");
  assert.equal(isReadingThroughConnections(without), false, `the marker notices the import gone from ${file}: it is not a marker that passes whatever is there`);
}

test("POSITIVE CONTROL (source, #5076): the twelve are walked, and each reads through a connection reader -- the marker is tested with the import there and with it removed", () => {
  assert.ok(TWELVE.every((file) => COVERED.includes(file)), "the guard walks all twelve");
  assert.equal(new Set(TWELVE).size, 12, "twelve distinct files: an empty or short list would pass for the wrong reason");
  for (const file of TWELVE) assertReadsThroughConnection(file);
});

test("NEGATIVE CONTROL (source, #5076): a `--label` or `--search` list added to any of the twelve is SEEN by the walk", () => {
  for (const file of TWELVE) assertLabelListIsSeen(file);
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
  assert.deepEqual((readMergedSince("a11ign/a11ign", SINCE_MS) as NumberedItem[]).map((pr) => pr.number), [3], "the retrospective's merged list answered: only the row MERGED in the window");
}

function assertBoardAndSweepRowsAnswer(merged: MergedRecorder): void {
  assert.deepEqual(fetchReadyIssueNumbers(), [3, 2, 1], "the board snapshot's ready list answered");
  assert.deepEqual(ghReadyReader({ key: "", repo: "a11ign/a11ign" }).listRows().map((row) => row.number), [3, 2, 1], "and the untiered count's");
  const recently = new Date(Date.now() - 10 * 60_000).toISOString();
  merged(4, recently, recently);
  assert.deepEqual(mergedPrsInWindow("a11ign/a11ign", 45).map((pr) => pr.number), [4], "the sweep's window read answered");
}
