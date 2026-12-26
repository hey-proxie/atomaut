// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: every read is handed a fake `run` and a fake `batch`.
/** The tracker lanes ride the one wave with the other repositories' lists, as `readLanesAfterOutageCheck` wires them. */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readOpenRowFollowUps } from "../../work-gate-program.ts";
import { readTrackerLanes } from "../../work-gate/tick.ts";
import { closedAnswerConnection, connectionOfSelected, readsClosedAnswerRows, readsRecentlyClosed, readsRowsByLabel, recentlyClosedConnection } from "../row-state/rows-by-label-fixtures.ts";
import { gateTickSource, workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { testEach } from "../../lib/test-each.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowsWorld } from "../../plugins/fakes/code-host-rows.ts";
import { askingRunFirst, standIn } from "../../plugins/fakes/rows/waves.test.support.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Answer, Call, ChairmanRow, FakeBatchOptions, FullPageCheck, KindRequest, LabelRequest, LanesWorldOptions, NamedLabel, NumberedRow, PrefixRequest } from "./work-gate-lane-reads.types.ts";

afterEach(() => forgetActivation());


const OPEN_ROWS = [{ number: 41, title: "open row", labels: [{ name: "ready" }], body: "", blockedBy: { nodes: [] }, milestone: null, updatedAt: "2026-10-06T05:00:00Z" }];
const CLAIMED = { number: 42, title: "claimed", labels: [{ name: "in-progress" }, { name: "session:worker-42" }], body: "", blockedBy: { nodes: [{ number: 9, state: "CLOSED" }] }, updatedAt: "2026-10-06T05:00:00Z" };
const QUIET = OPEN_ROWS;
const CLAIMED_ROWS = [...OPEN_ROWS, CLAIMED];

/**
 * Does the call carry each word, as an argument or as the by-label read's `label=<word>`? A label travels as `-F label=X`, not as `--label X`.
 * @param arguments_ the argv of one call
 * @param words the words the call must carry
 */
const hasWords = (arguments_: string[], ...words: string[]) => words.every((word) => arguments_.includes(word) || arguments_.includes(`label=${word}`));
const refused = (): never => { throw Object.assign(new Error("Command failed: gh"), { status: 1, stderr: "HTTP 502", stdout: "" }); };

function assertStandInRefusalAlone(lanes: readonly (readonly string[])[], lane: string, word: string) {
  const together = readTrackerLanes(standInRun([], [word]) as never, standInBatch([], [word])) as Record<string, unknown>;
  assert.equal(together[lane], null, `${lane}: refused is null, never []`);
  const others = lanes.filter(([name]) => name !== lane);
  for (const [other] of others) assert.notEqual(together[other], null, `${other} keeps its answer beside ${lane}'s refusal`);
  assert.deepEqual(together, readTrackerLanes(standInRun([], [word]) as never), `${lane}: the one-at-a-time read says the same`);
}

function assertFullPageRefusalAlone(lanes: readonly (readonly string[])[], lane: string, word: string) {
  const options = { open: FULL_PAGE, refuse: [word] };
  const together = readTrackerLanes(sequentialRun([], options) as never, fakeBatch([], options)) as Record<string, unknown>;
  assert.equal(together[lane], null, `${lane}: refused is null, never []`);
  const others = lanes.filter(([name]) => name !== lane);
  for (const [other] of others) assert.notEqual(together[other], null, `${other} keeps its answer beside ${lane}'s refusal`);
  assert.deepEqual(together, readTrackerLanes(sequentialRun([], options) as never), `${lane}: the one-at-a-time read says the same`);
}

/**
 * The `run` a test hands the gate: one call at a time, noted, answering by argv.
 * @param seen the list each call is noted in, in order
 * @param options what `ghAnswer` answers from
 */
function sequentialRun(seen: Call[], options = {}) {
  return (arguments_: string[], repository?: string) => { seen.push({ args: arguments_, repo: repository }); return ghAnswer(arguments_, options); };
}

/**
 * What `gh` answers, by argv. An `api` call it does not know (a chairman row's events) is refused, so the row says so by `chairmanReadRefused`. A call that would be a SEARCH
 * (`--label`, `--search`) or a list nobody asks any more (`pr list`, `issue list --state closed`) THROWS rather than answering: the gate sends none of them. The fold into the label lists
 * is made of GitHub's own argument lists, so it is pinned over these stubbed answers, and an open list that carries a chairman row makes that lane.
 * @param arguments_ the argv of the call
 * @param options what the call answers from
 * @param options.chairmanRows the chairman rows the needs:chairman read answers with
 * @param options.refuse the words whose calls are refused
 * @param options.open the open rows the open list answers with
 */
function ghAnswer(arguments_: string[], { chairmanRows = [] as unknown[], refuse = [] as string[], open = OPEN_ROWS as unknown[] } = {}): string {
  if (refuse.some((word) => hasWords(arguments_, word))) return refused();
  const labelled = byLabelAnswer(arguments_, chairmanRows, open);
  if (labelled !== undefined) return labelled;
  if (readsClosedAnswerRows(arguments_) !== null) return closedAnswerConnection([]);
  if (readsRecentlyClosed(arguments_)) return recentlyClosedConnection([{ number: 9, closedAt: "2026-10-06T04:00:00Z", updatedAt: "2026-10-06T04:00:00Z" }]);
  if (arguments_[0] === "api") return refused();
  if (arguments_[0] === "label") return JSON.stringify([{ name: "answer:product-manager" }]);
  if (isOpenIssueList(arguments_)) return JSON.stringify(open);
  throw new Error(`unexpected call: gh ${arguments_.join(" ")}`);
}

function byLabelAnswer(arguments_: string[], chairmanRows: unknown[], open: unknown[]): string | undefined {
  const byLabel = readsRowsByLabel(arguments_);
  if (byLabel === null) return undefined;
  if (byLabel.label === "needs:chairman") return connectionOfSelected(chairmanRows as never, arguments_);
  if (byLabel.label === "backlog") return connectionOfSelected((open as any[]).filter((row) => row.labels.some((label: NamedLabel) => label.name === "backlog")), arguments_);
  if (byLabel.label === "in-progress") return connectionOfSelected([{ number: 42, comments: [] }], arguments_);
  throw new Error(`unexpected by-label read: ${byLabel.state} rows labelled ${byLabel.label}`);
}

function isOpenIssueList(arguments_: string[]): boolean {
  return arguments_[0] === "issue" && arguments_.includes("--state") && arguments_.includes("open") && !arguments_.includes("--label") && !arguments_.includes("--search");
}

/**
 * A batch that answers as `ghAnswer` does and notes every call it was handed, one entry per BATCH.
 * @param batches the list each batch is noted in
 * @param options what `ghAnswer` answers from
 * @param options.chairmanRows the chairman rows the needs:chairman read answers with
 * @param options.refuse the words whose calls are refused
 * @param options.open the open rows the open list answers with
 */
function fakeBatch(batches: Call[][], options: FakeBatchOptions = {}) {
  return (calls: Call[]): Answer[] => {
    batches.push(calls);
    return calls.map((call) => {
      try { return { stdout: ghAnswer(call.args, options) }; } catch { return { failed: true as const, stdout: "", stderr: "HTTP 502", status: 1 }; }
    });
  };
}

/**
 * 500 open rows: the page that may have been cut, which nothing is made from. A full page is not folded, so each lane is asked on its own and can be refused on its own.
 */
const FULL_PAGE = Array.from({ length: 500 }, (_, at) => ({ ...OPEN_ROWS[0], number: 1000 + at }));

/**
 * A call by what it ASKS, not by the `api graphql` every connection read travels as.
 * @param call the call the gate made
 * @param call.args the argv it was made with
 */
function shape({ args: arguments_ }: Call): string {
  const byLabel = readsRowsByLabel(arguments_);
  if (byLabel !== null) return `rows labelled ${byLabel.label}`;
  const closedAnswer = readsClosedAnswerRows(arguments_);
  if (closedAnswer !== null) return `closed ${closedAnswer.kind}`;
  if (readsRecentlyClosed(arguments_)) return "recently closed";
  return arguments_.slice(0, 2).join(" ");
}

/** The stand-in call each operation of a lane makes: its name and what it is about. */
const LANE_CALLS = {
  readRowsByLabel: (request: LabelRequest) => standIn("readRowsByLabel", request.label, request.state),
  openRowsOf: () => standIn("openRowsOf"),
  labelNamesWithPrefix: (request: PrefixRequest) => standIn("labelNamesWithPrefix", request.prefix),
  closedRowsCarryingLabels: (request: KindRequest) => standIn("closedRowsCarryingLabels", request.kind),
  recentlyClosedRowsOf: () => standIn("recentlyClosedRowsOf"),
};

/**
 * The fake code host in place with the open rows `numbers` (`ready`; `claimed` ones are `in-progress` and blocked by the closed row #9). The repository has an answer label, so the closed rows that carry it are read.
 * @param options the world's setup
 * @param options.claimed whether the claimed row 42 is added, blocked by the closed row 9
 */
function lanesWorld({ claimed = false }: LanesWorldOptions = {}): FakeRowsWorld {
  const host = askingRunFirst(createFakeCodeHost(), LANE_CALLS);
  const world = host.rowsWorld;
  world.rows.set(41, fakeRow(world, 41, { title: "open row", labels: ["ready"], createdAt: "2026-10-06T05:00:00Z" }));
  if (claimed) addClaimedRowBlockedByClosedRow(world);
  substituteCodeHost(host);
  return world;
}

function addClaimedRowBlockedByClosedRow(world: FakeRowsWorld) {
  world.rows.set(42, fakeRow(world, 42, { title: "claimed", labels: ["in-progress", "session:worker-42"], blockedBy: [9], createdAt: "2026-10-06T05:00:00Z" }));
  world.rows.set(9, fakeRow(world, 9, { state: "CLOSED", closedAt: "2026-10-06T04:00:00Z", labels: [] }));
  world.labelsCreated.push("answer:product-manager");
}

/**
 * The `run` a test hands the gate: one call at a time, noted, refusing the calls `refuse` names the way `execFileSync` throws, answering `[]` (a stand-in call has nothing to answer).
 * @param seen the list each call is noted in, in order
 * @param refuse the words whose calls are refused
 */
function standInRun(seen: Call[], refuse: string[] = []) {
  return (arguments_: string[], repository?: string) => {
    seen.push({ args: arguments_, repo: repository });
    if (refuse.some((word) => arguments_.includes(word))) return refused();
    return "[]";
  };
}

/**
 * A batch that notes every call it was handed, one entry per BATCH, and fails the calls `refuse` names.
 * @param batches the list each batch is noted in
 * @param refuse the words whose calls fail
 */
function standInBatch(batches: Call[][], refuse: string[] = []) {
  return (calls: Call[]): Answer[] => {
    batches.push(calls);
    return calls.map((call) => (refuse.some((word) => call.args.includes(word)) ? { failed: true as const, stdout: "", stderr: "HTTP 502", status: 1 } : { stdout: "[]" }));
  };
}

const named = ({ args: arguments_ }: Call): string => arguments_.join(" ");

test("wave 2 on the fake: the one-at-a-time read asks backlog, chairman and open in today's order, and a run handed in is not batched", () => {
  lanesWorld();
  const seen: Call[] = [];
  const lanes = readTrackerLanes(standInRun(seen) as never);
  assert.deepEqual(seen.map(named), ["fake:readRowsByLabel backlog OPEN", "fake:readRowsByLabel needs:chairman OPEN", "fake:openRowsOf"], "each lane once, with no rehearsal pass");
  assert.deepEqual(lanes.openRowsRead?.map((row: NumberedRow) => row.number), [41], "the open rows came from the open list");
  assert.deepEqual(lanes.chairmanBlocked, []);
});

test("wave 2 on the fake: the three lanes arrive in ONE batch and nothing is left to read one at a time; the lanes are the one-at-a-time read's", () => {
  lanesWorld();
  const batches: Call[][] = [];
  const seen: Call[] = [];
  const together = readTrackerLanes(standInRun(seen) as never, standInBatch(batches));
  assert.equal(batches.length, 1, "one batch, not one per lane");
  assert.deepEqual(batches[0].map(named), ["fake:readRowsByLabel backlog OPEN", "fake:readRowsByLabel needs:chairman OPEN", "fake:openRowsOf"]);
  assert.deepEqual(seen, []);
  assert.deepEqual(together, readTrackerLanes(standInRun([]) as never));
});

test("wave 2 on the fake: a refusal in ANY one lane is that lane's null, beside the other lanes' answers", () => {
  lanesWorld();
  const lanes = [["promotableRows", "backlog"], ["chairmanBlocked", "needs:chairman"], ["openRowsRead", "fake:openRowsOf"]] as const;
  for (const [lane, word] of lanes) assertStandInRefusalAlone(lanes, lane, word);
});

test("wave 3 on the fake: a claimed row with a cleared blocker asks comments, the closed-answer label list (and the reads it leads to) and the closings, all in ONE batch", () => {
  lanesWorld({ claimed: true });
  const batches: Call[][] = [];
  const seen: Call[] = [];
  const together = readOpenRowFollowUps(CLAIMED_ROWS, { run: standInRun(seen) as never, batch: standInBatch(batches) });
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].map(named).toSorted(compareCodeUnits), ["fake:closedRowsCarryingLabels issues", "fake:closedRowsCarryingLabels pullRequests", "fake:labelNamesWithPrefix answer:", "fake:readRowsByLabel in-progress OPEN", "fake:recentlyClosedRowsOf"].toSorted(compareCodeUnits));
  assert.deepEqual(together.claimedComments?.map((row: NumberedRow) => row.number), [42]);
  assert.ok(together.closings instanceof Map && together.closings.get(9) !== undefined, "the closings are the closings read, keyed by row");
  assert.deepEqual(seen, [], "and nothing is left to read one at a time");
  assert.deepEqual(together, readOpenRowFollowUps(CLAIMED_ROWS, { run: standInRun([]) as never }), "the same follow-ups");
});

test("THE CONDITIONAL READS STAY CONDITIONAL, on the fake: a tracker with nothing claimed asks for no more than it did", () => {
  lanesWorld();
  const batches: Call[][] = [];
  const seen: Call[] = [];
  const together = readOpenRowFollowUps(QUIET, { run: standInRun(seen) as never, batch: standInBatch(batches) });
  const before: Call[] = [];
  const oneByOne = readOpenRowFollowUps(QUIET, { run: standInRun(before) as never });
  assert.equal(together.claimedComments, null, "not asked, as before");
  assert.equal(together.closings, null);
  assert.deepEqual(batches, [], "one call is not a batch: it costs a spawn and saves nothing");
  assert.deepEqual(seen.map(named), before.map(named), "the same calls, none added, none dropped");
  assert.deepEqual(together, oneByOne);
});

test("a refusal in wave 3 is that read's null, beside the others' answers, on the fake", () => {
  lanesWorld({ claimed: true });
  const batches: Call[][] = [];
  const together = readOpenRowFollowUps(CLAIMED_ROWS, { run: standInRun([]) as never, batch: standInBatch(batches, ["in-progress"]) });
  assert.equal(together.claimedComments, null, "refused is null");
  assert.ok(together.closings instanceof Map, "the closings were still read");
  assert.deepEqual(together, readOpenRowFollowUps(CLAIMED_ROWS, { run: standInRun([], ["in-progress"]) as never }));
});

test("wave 2: open arrives alone in the batch and backlog and needs:chairman are made from it; the lanes are what the one-at-a-time read returned (#4899)", () => {
  const BACKLOG_ROW = { ...OPEN_ROWS[0], number: 43, title: "backlog row", labels: [{ name: "backlog" }] };
  const open = [...OPEN_ROWS, BACKLOG_ROW];
  const batches: Call[][] = [];
  const seen: Call[] = [];
  const together = readTrackerLanes(sequentialRun(seen, { open }) as never, fakeBatch(batches, { open }));
  assert.equal(batches.length, 1, "one batch, not one per lane");
  assert.deepEqual(batches[0].map(shape), ["issue list"], "the open list alone: the two label lists are not asked");
  assert.deepEqual(seen, [], "and nothing is left over to read one at a time");
  assert.deepEqual(together.promotableRows?.map((row: NumberedRow) => row.number), [43], "POSITIVE CONTROL: the backlog lane is not empty, so equal means made from the list");
  assert.deepEqual(together, readTrackerLanes(sequentialRun([], { open }) as never), "the same lanes as the one-at-a-time by-label reads give (the fake answers backlog from the open rows)");
});

const FULL_PAGE_CHECKS: FullPageCheck[] = [
  {
    name: "the open list, then the lists it could not answer",
    check: ({ batches }) => assert.equal(batches.length, 2, "the open list, then the lists it could not answer"),
  },
  { name: "the open list alone first", check: ({ batches }) => assert.deepEqual(batches[0].map(shape), ["issue list"]) },
  {
    name: "the two label lists together in the second",
    check: ({ batches }) => assert.deepEqual(batches[1].map(shape).toSorted(compareCodeUnits), ["rows labelled backlog", "rows labelled needs:chairman"]),
  },
  { name: "nothing left to read one at a time", check: ({ seen }) => assert.deepEqual(seen, [], "nothing left over to read one at a time") },
  {
    name: "the lanes are the one-at-a-time read's",
    check: ({ together }) => assert.deepEqual(together, readTrackerLanes(sequentialRun([], { open: FULL_PAGE }) as never), "the same lanes"),
  },
];

testEach("a FULL open page is not folded: the two label lists are asked, together in ONE more batch, and the lanes are the one-at-a-time read's", FULL_PAGE_CHECKS, (testCase) => {
  const batches: Call[][] = [];
  const seen: Call[] = [];
  const together = readTrackerLanes(sequentialRun(seen, { open: FULL_PAGE }) as never, fakeBatch(batches, { open: FULL_PAGE }));
  testCase.check({ batches, seen, together });
});

test("a refusal in ANY one lane is that lane's null, beside the other lanes' answers", () => {
  const lanes = [["promotableRows", "backlog"], ["chairmanBlocked", "needs:chairman"], ["openRowsRead", "500"]] as const;
  for (const [lane, word] of lanes) assertFullPageRefusalAlone(lanes, lane, word);
});

test("#4899: a refused OPEN list is its null, and the label lanes it would have made are then asked on their own, never answered [] from nothing", () => {
  const seen: Call[] = [];
  const batches: Call[][] = [];
  const options = { refuse: ["500"] };
  const together = readTrackerLanes(sequentialRun(seen, options) as never, fakeBatch(batches, options));
  assert.equal(together.openRowsRead, null, "refused is null");
  assert.notEqual(together.promotableRows, null, "the backlog lane was asked, and answered");
  assert.notEqual(together.chairmanBlocked, null, "and so was the chairman lane");
  assert.deepEqual(batches[1].map(shape).toSorted(compareCodeUnits), ["rows labelled backlog", "rows labelled needs:chairman"], "asked together, as the fold's fall-through");
  assert.deepEqual(seen, [], "and not one by one");
});

test("#4899: a lane refused while the open list is complete cannot be: it is not asked, so nothing is reported refused that was never sent", () => {
  const batches: Call[][] = [];
  const options = { refuse: ["backlog", "needs:chairman"] };
  const together = readTrackerLanes(sequentialRun([], options) as never, fakeBatch(batches, options));
  assert.deepEqual(batches[0].map(shape), ["issue list"]);
  assert.deepEqual(together.promotableRows, [], "made from the complete list: no backlog rows in it");
  assert.deepEqual(together.chairmanBlocked, []);
});

test("a chairman row's events are NOT foreseen by the batch: they run one at a time through run, as before", () => {
  const batches: Call[][] = [];
  const seen: Call[] = [];
  const chairmanRows = [{ number: 7, title: "asks", updatedAt: "2026-10-06T05:00:00Z", labels: [{ name: "needs:chairman" }] }];
  const open = [...OPEN_ROWS, ...chairmanRows];
  const together = readTrackerLanes(sequentialRun(seen, { chairmanRows, open }) as never, fakeBatch(batches, { chairmanRows, open }));
  assert.equal(batches[0].length, 1, "the open list went alone; the chairman lane was made from it");
  assert.ok(seen.length > 0 && seen.every(({ args: arguments_ }) => arguments_[0] === "api"), "the events calls were left to the one-at-a-time run");
  assert.deepEqual(together.chairmanBlocked?.map((row: ChairmanRow) => [row.number, row.chairmanReadRefused]), [[7, true]]);
});

test("wave 3: the closed-answer reads FOLLOW the label list when its answer is only known after the first batch, so they run one at a time while the comments, the label list and the closings go in ONE batch", () => {
  const asked = { batches: [] as Call[][], seen: [] as Call[] };
  const together = readOpenRowFollowUps(CLAIMED_ROWS, { run: sequentialRun(asked.seen) as never, batch: fakeBatch(asked.batches) });
  assert.equal(asked.batches.length, 1);
  assert.deepEqual(asked.batches[0].map(shape).toSorted(compareCodeUnits), ["rows labelled in-progress", "recently closed", "label list"].toSorted(compareCodeUnits));
  assert.deepEqual(together.claimedComments, [{ number: 42, comments: [] }]);
  assert.ok(together.closings instanceof Map && together.closings.get(9) !== undefined, "the closings are the closings read, keyed by row");
  assert.deepEqual(asked.seen.map(shape), ["closed issues", "closed pullRequests"], "the closed-answer reads follow the label list, so they run one at a time, as they did");
  assert.deepEqual(together, readOpenRowFollowUps(CLAIMED_ROWS, { run: sequentialRun([]) as never }), "the same follow-ups");
});

test("THE WIRING: main reads the tracker lanes and the follow-ups through the two waves, and no longer one by one", () => {
  const source = workGateSource();
  const main = gateTickSource(source);
  assert.match(main, /readLanesAfterOutageCheck\(\)/);
  assert.match(main, /readOpenRowFollowUps\(allOpen\)/);
  assert.doesNotMatch(main, /\breadPromotableRows\(\)|\breadChairmanBlocked\(\)|\breadOpenRows\(\)|\bclaimedRowCommentsWhenHeld\(|\bclosingsWhenRowsCleared\(|\bclosedAnswerRows\(\)/);
});
