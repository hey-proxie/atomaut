// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- importing `work-gate.ts` reaches `defaultRun` (`execFileSync("gh", ...)`), and this file never lets it run: `orgHealthNow` is handed the clock, the last merge, the exact-start read, the fleet reading, the lab-job read, the waits and the log, and `readMilestoneMoves` reads the events and the closed pull requests from the fake code host's rows (A11-160, step 6).
/**
 * The 120-minute bound is written out as `120` and never as `MILESTONE_CLOCK_MINUTES`, so moving the constant turns these tests red.
 * The exact-start read is conditional, made only once the merge proxy has tripped.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { orgHealthNow, readMilestoneMoves } from "../../work-gate/org-health.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { BoardRow, OrderPrompt, OrderSubject } from "../index.types.ts";
import type { ClosedPull, TickInputs, TrackerEvent } from "./milestone-clock-exact-start.types.ts";

afterEach(() => forgetActivation());

const MINUTE_MS = 60_000;
const NOW = Date.parse("2026-10-08T22:00:00Z");
const SUBJECT = "primary-milestone-idle";
const iso = (ms: number) => new Date(ms).toISOString();
const ago = (minutes: number) => NOW - minutes * MINUTE_MS;

const PRIMARY = { number: 10, title: "v3 — Ready for a first outside adopter", dueOn: null, description: "THE PRIMARY GOAL.\n\nPrimary: yes" };

/**
 * The primary clock counts a row only when its Region names an adopter-facing path, and a row with no readable Region is never counted. Every fixture row carries this Region, under `packages/cli/`, so each one is counted.
 */
const ADOPTER_REGION = "## Region\n\n```\npackages/cli/src/example.ts\n```\n";
const withRegion = (body: string) => (body === "" ? ADOPTER_REGION : `${body}\n\n${ADOPTER_REGION}`);

const row = (number: number, labels: string[], createdMinutesAgo: number): BoardRow => ({
  number, title: `row ${number}`, labels: labels.map((name) => ({ name })), body: withRegion(""), milestone: PRIMARY, createdAt: iso(ago(createdMinutesAgo)), updatedAt: iso(ago(1)), blockedBy: { nodes: [] },
});
/** Three unclaimed rows, the newest opened `idle` minutes ago. */
const threeRows = (idle: number): BoardRow[] => [row(101, ["parked", "lane:any"], idle + 300), row(102, ["backlog", "lane:any"], idle + 200), row(103, ["backlog", "lane:any"], idle)];

const decideArguments = { prs: [], required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: [], primaryDrift: null, claimRefusals: [] };

function assertNoExtraRead(what: string, arguments_: Parameters<typeof tick>[0]) {
  const { asked, clock } = tick({ ...arguments_ });
  assert.equal(asked.length, 0, `${what}: no extra call`);
  assert.deepEqual(clock, [], what);
}

/**
 * One org-health tick as `main` runs it; `asked` records every call to the exact-start read.
 *
 * @param given the tick's inputs
 * @param given.rows the open rows the tick reads, or null when they cannot be read
 * @param given.lastMerge minutes since the last merge, or null when the merge cannot be read
 * @param given.moves what the exact-start read answers: a move time, null, or "throws"
 */
function tick({ rows, lastMerge = 600, moves = { at: null } }: TickInputs) {
  const said: string[] = [];
  const asked: unknown[] = [];
  const orders = orgHealthNow(
    { prsRead: [], readyRead: [], openRowsRead: rows, decideArgs: decideArguments, decided: [] } as never,
    { now: NOW, lastMergedAt: () => (lastMerge === null ? null : ago(lastMerge)), log: (line: string) => { said.push(line); }, 
      readCaptures: (() => ({ captures24h: 3, lastCaptureAt: ago(10) })) as never, readLabJobs: () => [], readWaits: (() => null) as never, teamAccess: () => undefined,
      readMilestoneMoves: ((input: unknown) => { asked.push(input); if (moves === "throws") throw new Error("gh refused"); return moves; }) as never },
  );
  return { clock: orders.filter((order: OrderSubject) => order.subject === SUBJECT), orders, said, asked };
}

test("POSITIVE CONTROL: nothing newer than the merge still TRIPS at 121 minutes, and the extra read was asked once", () => {
  const { clock, asked } = tick({ rows: threeRows(121), lastMerge: 180, moves: { at: null } });
  assert.equal(clock.length, 1);
  assert.match(clock[0].prompt, /#101\b/, "the oldest open row is still named");
  assert.equal(asked.length, 1, "ONE extra read on the path that would alarm");
  assert.deepEqual(asked[0], { primary: 10, openRows: [101, 102, 103], since: ago(120) }, "it asks about the primary milestone's open rows, over the clock's own bound");
});

test("a claim released WITHOUT a merge 30 minutes ago, with the last merge 3 hours ago, is CLEAR (the proxy alone would have tripped)", () => {
  assert.deepEqual(tick({ rows: threeRows(121), lastMerge: 180, moves: { at: ago(30) } }).clock, []);
});

test("a pull request closed unmerged 30 minutes ago is CLEAR; the same read answering 'a move 130 minutes ago' still TRIPS, and says since WHEN", () => {
  assert.deepEqual(tick({ rows: threeRows(121), lastMerge: 180, moves: { at: ago(30) } }).clock, []);
  const late = tick({ rows: threeRows(200), lastMerge: 300, moves: { at: ago(130) } }).clock;
  assert.equal(late.length, 1);
  const since = iso(ago(130)).replace(/\.\d+Z$/, "Z");
  assert.match(late[0].prompt, new RegExp(`since ${since}`), "the order's start is the move, not the merge");
});

test("a merge NEWER than the move wins: the later of the two starts the clock", () => {
  assert.deepEqual(tick({ rows: threeRows(121), lastMerge: 30, moves: { at: ago(130) } }).clock, []);
  assert.equal(tick({ rows: threeRows(121), lastMerge: 130, moves: { at: ago(180) } }).clock.length, 1);
});

test("a clear milestone makes ZERO extra calls: a merge 30 minutes ago, rows newer than 120 minutes, a claimed row, no primary milestone, a refused merge read", () => {
  const claimed = threeRows(121);
  claimed[2] = row(103, ["in-progress", "session:worker-103"], 121);
  const unmarked = threeRows(121).map((r) => ({ ...r, milestone: { ...PRIMARY, description: "Out of release." } }));
  for (const [what, arguments_] of [["recent merge", { rows: threeRows(121), lastMerge: 30 }], ["rows 119 minutes old", { rows: threeRows(119), lastMerge: 600 }],
    ["a claimed row", { rows: claimed, lastMerge: 600 }], ["no primary milestone", { rows: unmarked, lastMerge: 600 }], ["merge read refused", { rows: threeRows(121), lastMerge: null }],
    ["open rows unread", { rows: null, lastMerge: 600 }]] as const) assertNoExtraRead(what, arguments_);
});


test("an unreadable extra read (null, or a throw) is UNKNOWN: no order, said on the log, never clear", () => {
  for (const moves of [null, "throws"] as const) assertUnknownRead(moves);
});

function assertUnknownRead(moves: null | "throws") {
  const { clock, said } = tick({ rows: threeRows(121), lastMerge: 180, moves });
  assert.deepEqual(clock, [], `${moves}: no order`);
  assert.ok(said.some((line) => line.includes(`${SUBJECT} UNKNOWN`) && line.includes("not read as clear")), `${moves}: says so`);
}

test("the other orders' `ALSO TRIPPED` line stops naming the clock when the exact start clears it, and keeps it when it still trips", () => {
  const stillTripped = tick({ rows: threeRows(121), lastMerge: 600, moves: { at: null } });
  const others = stillTripped.orders.filter((order: OrderSubject) => order.subject !== SUBJECT);
  assert.ok(others.length > 0, "POSITIVE CONTROL: another signal (`idle-with-open-rows`, which reads the same unclaimed rows) trips beside the clock");
  assert.ok(others.every((order: OrderPrompt) => order.prompt.includes(SUBJECT)), "while the clock trips, every other order names it");
  assert.match(stillTripped.clock[0].prompt, /ALSO TRIPPED \(\d+\): [^\n]*idle-with-open-rows/, "and the clock's own order names them");
  const cleared = tick({ rows: threeRows(121), lastMerge: 600, moves: { at: ago(30) } });
  assert.deepEqual(cleared.clock, []);
  const clearedOthers = cleared.orders.filter((order: OrderSubject) => order.subject !== SUBJECT);
  assert.equal(clearedOthers.length, others.length, "the other orders are still there");
  assert.ok(clearedOthers.every((order: OrderPrompt) => !order.prompt.includes(SUBJECT)), "but none names a clock that no longer trips");
});

const OPEN_ROWS = [101, 102, 103];
const SINCE = ago(120);
const event = (minutes: number, over: Partial<TrackerEvent> = {}): TrackerEvent => ({ at: iso(ago(minutes)), event: "unlabeled", label: "session:worker-101", milestone: 10, pr: false, ...over });
const pull = (minutes: number, body = "Closes a11ign/a11ign#102"): ClosedPull => ({ at: iso(ago(minutes)), closedAt: iso(ago(minutes)), body });

const read = (gh: ReturnType<typeof fakeGh>, repos = ["a11ign/agent-org"]) =>
  readMilestoneMoves({ primary: 10, openRows: OPEN_ROWS, since: SINCE }, { run: gh.run, tracker: "a11ign/a11ign", repos });
/**
 * The fake code host's tracker events and each repository's closed pull requests, a page at a time.
 *
 * @param given the fake's contents and the read that fails
 * @param given.events the tracker's issue events
 * @param given.pulls the closed pull requests, keyed by repository
 * @param given.refuse the read that fails, `events` or `pulls`, or empty for none
 */
function fakeGh({ events = [] as TrackerEvent[], pulls = {} as Record<string, ClosedPull[]>, refuse = "" }) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.gate.issueEvents = events;
  world.gate.closedPulls = [];
  world.gate.closedPullsByRepo = new Map(Object.entries(pulls));
  if (refuse === "events") world.failures.set("issueEventsPage", new Error("HTTP 403"));
  else if (refuse === "pulls") world.failures.set("closedPullsPage", new Error("HTTP 403"));
  substituteCodeHost(host);
  const refused = (): never => { throw new Error("the fake code host acts on its own state: no gh is run"); };
  return { run: refused, calls: world.calls };
}

test("the read: a claim label coming off a milestone row, and a milestone row closing, are moves; the newest wins", () => {
  const closingEvents = [event(10, { event: "closed", label: "" }), event(30), event(90)];
  assert.deepEqual(read(fakeGh({ events: closingEvents })), { at: ago(10) });
  const unclaimingEvents = [event(30, { label: "in-progress" }), event(90)];
  assert.deepEqual(read(fakeGh({ events: unclaimingEvents })), { at: ago(30) });
});

test("the read: events that are NOT moves are ignored (another milestone, a pull request, an unrelated label, a label added, a move older than the window)", () => {
  const events = [event(5, { milestone: 7 }), event(6, { pr: true }), event(7, { label: "ready" }), event(8, { event: "labeled" }), event(9, { milestone: 0 }), event(200)];
  const withOldMove = [...events, event(121, { event: "unlabeled" })];
  assert.deepEqual(read(fakeGh({ events: withOldMove })), { at: null }, "nothing in the window");
  const withRealMove = [...events, event(40)];
  assert.deepEqual(read(fakeGh({ events: withRealMove })), { at: ago(40) }, "and the one real move among them is found");
});

test("the read: a pull request closed UNMERGED that declares it closes an open row of the milestone is a move; one closing another row, or `Closes: none`, is not", () => {
  const pulls = { "a11ign/agent-org": [pull(20, "Closes a11ign/a11ign#555"), pull(25, "Closes: none -- docs"), pull(30), pull(200)] };
  assert.deepEqual(read(fakeGh({ pulls })), { at: ago(30) });
  const pullsNotClosingRows = { "a11ign/agent-org": [pull(20, "Closes a11ign/a11ign#555"), pull(25, "Closes: none -- docs")] };
  assert.deepEqual(read(fakeGh({ pulls: pullsNotClosingRows })), { at: null });
});

test("the read: each declared repository is asked, and a bare `Closes #102` on another repository closes ITS row 102, not the tracker's", () => {
  const gh = fakeGh({ pulls: { "a11ign/agent-org": [pull(10, "Closes #102"), pull(50)], "a11ign/layer": [pull(15), pull(12, "Closes a11ign/other#102")] } });
  assert.deepEqual(read(gh, ["a11ign/agent-org", "a11ign/layer"]), { at: ago(15) });
  assert.deepEqual(gh.calls.filter((call) => call.startsWith("closedPullsPage")), ["closedPullsPage a11ign/agent-org", "closedPullsPage a11ign/layer"], "one list per repository");
});

test("the read: a refused call is UNKNOWN (null), and so is a list that does not reach back to the window's start", () => {
  const moves = [event(30)];
  assert.equal(read(fakeGh({ events: moves, refuse: "events" })), null, "events refused");
  assert.equal(read(fakeGh({ events: moves, refuse: "pulls" })), null, "pull requests refused");
  const crowded = Array.from({ length: 300 }, (_, i) => event(1 + (i % 100) * 0.1, { label: "ready" }));
  assert.equal(read(fakeGh({ events: crowded })), null, "300 events all newer than the window: a move beyond them cannot be ruled out");
  const reaches = [...Array.from({ length: 150 }, (_, i) => event(1 + i * 0.1, { label: "ready" })), event(500, { label: "ready" })];
  assert.deepEqual(read(fakeGh({ events: reaches })), { at: null }, "a list that reaches back past the window is answered, from its second page");
});
