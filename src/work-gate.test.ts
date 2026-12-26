// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN against a stub `gh-real` the test writes (`A11Y_GH_REAL`) and the gate's readers are handed a stub `run` and `batch`; no real `gh` starts and nothing reaches the network or any account's config.
/**
 * The gate asks GitHub for no row twice: a label's list is made from the open list when that list is COMPLETE and names every field the label's read asks for, and a read GitHub says is unchanged costs no point.
 * A full open list may have been cut, so nothing is made from it. The rehearsal answers `[]`, which is no connection, and a reader turns that into `null` and not into a crash.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { OPEN_ROWS_LIMIT, readWithFirstWaveTogether } from "./work-gate/reads/read-memo-and-exit.ts";
import { readChairmanBlocked } from "./work-gate/causes/rows-chairman.ts";
import { readOpenRows, readPromotableRows, readReadyRows } from "./work-gate/reads.ts";
import { readTrackerLanes } from "./work-gate/tick.ts";
import { READY_LABEL } from "./claims/claim-labels.ts";
import { BACKLOG_LABEL, NEEDS_CHAIRMAN_LABEL } from "./project/project-vocabulary.ts";
import { connectionOfSelected, readsRowsByLabel } from "./packaging/row-state/rows-by-label-fixtures.ts";
import { readRowsByLabel } from "./ticket-port/rows-by-label.ts";
import { compareCodeUnits } from "./lib/code-unit-order.ts";
import type { RepositoryCall } from "./work-gate.types.ts";
import type { GhRun, GhRunInRepository } from "./work-gate/index.types.ts";

const row = (number: number, labels: string[]) => ({
  number, title: `row ${number}`, labels: labels.map((name) => ({ name })), body: "## Region\n\n```\nsrc/x.ts\n```\n", blockedBy: [], milestone: null,
  updatedAt: "2026-10-10T12:00:00Z", subIssuesSummary: { total: 0, completed: 0, percentCompleted: 0 },
  createdAt: `2026-10-09T12:${String(60 - Math.min(number, 59)).padStart(2, "0")}:00Z`,
});

/** Open rows, newest first, as `gh issue list` orders them. */
const FIXTURE = [row(9, [READY_LABEL]), row(8, [BACKLOG_LABEL]), row(7, [NEEDS_CHAIRMAN_LABEL]), row(6, []), row(5, [BACKLOG_LABEL, "lane:any"]), row(4, [READY_LABEL, BACKLOG_LABEL]), row(3, [])];

/**
 * The server's two answers: `gh issue list --state open --limit N --json F` (the whole list; the page size and the fields are GitHub's) and, since #5050, the by-label
 * CONNECTION read (`repository.issues(labels:)`, which is no search) cut to the fields it selected. `gh issue list --label` is not answered: the gate no longer sends one.
 * @param open the open rows, newest first, as `gh issue list` orders them
 */
function serverSide(open: ReturnType<typeof row>[]): GhRun {
  return (commandArguments: string[]): string => {
    const byLabel = readsRowsByLabel(commandArguments);
    if (byLabel !== null) {
      assert.equal(byLabel.state, "OPEN", `an unexpected by-label read: gh ${commandArguments.join(" ")}`);
      return connectionOfSelected(open.filter((r) => r.labels.some((label) => label.name === byLabel.label)) as never, commandArguments);
    }
    if (commandArguments[0] === "api") return commandArguments.some((a) => a.endsWith("/events")) ? "2026-10-10T11:00:00Z\n" : "";
    assert.deepEqual(commandArguments.slice(0, 2), ["issue", "list"], `an unexpected call: gh ${commandArguments.join(" ")}`);
    assert.ok(!commandArguments.includes("--label") && !commandArguments.includes("--search"), `a SEARCH-backed list is no longer asked (#5050): gh ${commandArguments.join(" ")}`);
    const at = (flag: string) => commandArguments[commandArguments.indexOf(flag) + 1];
    const fields = at("--json").split(",");
    const rows = open.slice(0, Number(at("--limit")));
    return JSON.stringify(rows.map((r) => Object.fromEntries(fields.map((f) => [f, (r as any)[f]]))));
  };
}

/**
 * A `batch` that answers as the server does and keeps what it was asked.
 * @param server answers one call's arguments with its stdout
 */
function countingBatch(server: GhRun) {
  const asked: string[][] = [];
  const batch = (calls: RepositoryCall[]) => {
    for (const call of calls) asked.push(call.args);
    return calls.map((call) => ({ stdout: server(call.args) }));
  };
  return { asked, batch };
}

/**
 * The reference: each reader asked of the server, one by one, as the gate did before the fold.
 * @param server answers one call's arguments with its stdout
 */
const reference = (server: GhRun) => ({
  promotableRows: readPromotableRows(server), chairmanBlocked: readChairmanBlocked(server), openRowsRead: readOpenRows({ run: server }),
});

/**
 * The by-label read of one lane, or `null` when the read is refused: a read asking for a field the open list does not carry is not folded.
 * @param select the fields the read asks for
 * @param read answers one call's arguments with its stdout
 */
const byLabel = (select: string, read: GhRun) => {
  try { return readRowsByLabel({ label: BACKLOG_LABEL, state: "OPEN", select, run: read }); } catch { return null; }
};

/**
 * The three lanes of one repository, each read through the given runner, aimed at `repository` when one is named.
 * @param read answers one call's arguments, and the repository it is aimed at, with its stdout
 */
const lanes = (read: GhRunInRepository) => ["o/a", "o/b"].map((repository) => {
  const aim = (commandArguments: string[]) => read(commandArguments, repository);
  return { readyRows: readReadyRows(aim), promotableRows: readPromotableRows(aim), chairmanBlocked: readChairmanBlocked(aim), openRows: readOpenRows({ run: aim }) };
});

/**
 * The open list and the two by-label reads of test (1c), each answered by `read`.
 * @param read answers one call's arguments with its stdout
 */
const wave = (read: GhRun) => ({
  open: read(["issue", "list", "--state", "open", "--limit", String(OPEN_ROWS_LIMIT), "--json", "number,labels"]),
  narrower: byLabel("number assignees", read),
  same: byLabel("number", read),
});

test("(1a) THE CONTROL: the folded lanes are the server-side lanes, row for row, and the wave sends ONE call where it sent three", () => {
  const server = serverSide(FIXTURE);
  const unfolded = reference(server);
  assert.ok((unfolded.promotableRows ?? []).length > 0, "POSITIVE CONTROL: the fixture has backlog rows, so an empty lane would not pass for equal");
  assert.ok((unfolded.chairmanBlocked ?? []).length > 0, "POSITIVE CONTROL: and a chairman row");
  const { asked, batch } = countingBatch(server);
  const folded = readTrackerLanes(server, batch);
  assert.deepEqual(folded, unfolded, "the same rows, in the same order, with the same fields");
  assert.equal(asked.length, 1, `one call for three lanes: ${asked.map((a) => a.slice(0, 5).join(" ")).join(" | ")}`);
  assert.deepEqual(asked[0].slice(0, 4), ["issue", "list", "--state", "open"]);
  assert.ok(!asked[0].includes("--label"), "the one call is the whole open list");
  assert.deepEqual(asked.filter((a) => readsRowsByLabel(a) !== null), [], "and no by-label connection read was sent beside it: all three are made from it (#5050)");
});

test("(1b) a FULL open list may have been cut, so nothing is made from it: the label reads are asked as they were (together, in a second batch), and a row beyond the cut is found", () => {
  const filler = Array.from({ length: OPEN_ROWS_LIMIT + 20 }, (_, at) => row(1000 + at, []));
  const beyond = row(2000, [BACKLOG_LABEL]);
  const open = [...FIXTURE, ...filler, beyond];
  const server = serverSide(open);
  const openList = server(["issue", "list", "--state", "open", "--limit", String(OPEN_ROWS_LIMIT), "--json", "number,labels"]);
  assert.ok(JSON.parse(openList).length === OPEN_ROWS_LIMIT, "POSITIVE CONTROL: the open list does come back full");
  const unfolded = reference(server);
  const direct: string[][] = [];
  const answeringAlone = (commandArguments: string[]) => { direct.push(commandArguments); return server(commandArguments); };
  const { asked, batch } = countingBatch(server);
  const folded = readWithFirstWaveTogether((read) => ({ promotableRows: readPromotableRows(read), chairmanBlocked: readChairmanBlocked(read), openRowsRead: readOpenRows({ run: read }) }), { run: answeringAlone, batch });
  assert.deepEqual(folded, unfolded);
  assert.ok((folded.promotableRows ?? []).some((r: any) => r.number === 2000), "the backlog row beyond the 500 is in the lane");
  assert.equal(readsRowsByLabel(asked[0]), null, "the batch sent the whole list first");
  assert.deepEqual(asked.slice(1).map((a) => readsRowsByLabel(a)?.label ?? "").toSorted(compareCodeUnits), [BACKLOG_LABEL, NEEDS_CHAIRMAN_LABEL].toSorted(compareCodeUnits), "and then the two by-label reads, together, as they were asked before the fold");
  assert.equal(direct.filter((a) => a[0] === "issue" || readsRowsByLabel(a) !== null).length, 0, "none of them one by one");
});

test("(1c) a read that asks for a field the open list does not carry is not folded", () => {
  const server = serverSide(FIXTURE.map((r) => ({ ...r, assignees: [] })) as any);
  const { asked, batch } = countingBatch(server);
  const answered = readWithFirstWaveTogether(wave, { run: server, batch });
  assert.equal(asked.length, 2, `the open list and the read with the extra field; the read of \`number\` alone is made from the list: ${asked.map((a) => a.join(" ")).join(" | ")}`);
  assert.deepEqual(asked.map((a) => readsRowsByLabel(a) !== null), [false, true], "the one by-label read sent is the one the list could not answer");
  assert.ok((answered.narrower ?? []).length > 0 && answered.narrower!.every((r: any) => Array.isArray(r.assignees)), "POSITIVE CONTROL: the sent read has the field the list lacks");
  assert.deepEqual(answered.same, [{ number: 8 }, { number: 5 }, { number: 4 }], "and the folded one is the list's backlog rows, newest first");
});

test("(1d) each repository's tracker is folded into its OWN open list: two trackers, two calls where it was eight", () => {
  const serverA = serverSide(FIXTURE);
  const serverB = serverSide([row(31, [READY_LABEL]), row(30, [BACKLOG_LABEL])]);
  const bySide = (repository: string | undefined) => (repository === "o/b" ? serverB : serverA);
  const asked: RepositoryCall[] = [];
  const batch = (calls: RepositoryCall[]) => {
    asked.push(...calls);
    return calls.map((call) => ({ stdout: bySide(call.repo)(call.args) }));
  };
  const run = (commandArguments: string[], repository?: string) => bySide(repository)(commandArguments);
  const folded = readWithFirstWaveTogether(lanes, { run, batch });
  const unfolded = lanes(run);
  assert.deepEqual(folded, unfolded);
  assert.deepEqual(asked.map((c) => c.repo ?? "").toSorted(compareCodeUnits), ["o/a", "o/b"], "one call per repository");
  assert.ok(asked.every((c) => readsRowsByLabel(c.args) === null && c.args[0] === "issue"), "and each is the whole open list, with no by-label read beside it (#5050)");
  assert.ok(unfolded[1].readyRows!.length === 1 && unfolded[1].promotableRows!.length === 1, "POSITIVE CONTROL: the second repository's lanes are not empty, so a lane made from the FIRST repository's list would differ");
});
