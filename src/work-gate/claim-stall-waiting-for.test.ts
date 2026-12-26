// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh`, `herdr` or `git` is run; the rows, facts and clock are fixtures, and the only files written are in a temporary directory (#1183)
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claimStallTick } from "./claim-stall-tick.ts";
import { claimRecordComment } from "../row-claim-program.ts";
import { recordStalledNudges } from "../claims/claim-stall.ts";
import { STALL_UNTOLD_RELEASE_MS } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { FAILURE_LEDGER_FILE, parseFailureLedger } from "../failures/failure-ledger.ts";
import { STOPPED_CLAIMANT_MINUTES } from "../claims/idle-claimant.ts";
import type { WaitFacts } from "../holds/wait-condition.types.ts";
import type { DirectoryBody, Comment, Facts, Order, RecordedReading, TimedOrder, TimedReading } from "./claim-stall-waiting-for.types.ts";

const MIN = 60_000;
const T0 = Date.parse("2026-10-10T09:00:00Z");
const NUDGE_AT = STOPPED_CLAIMANT_MINUTES;
/** Long enough past the first nudge that an unanswered nudge is released, as the ledger test's horizon is. */
const HORIZON = NUDGE_AT + STALL_UNTOLD_RELEASE_MS / MIN + 5;
/**
 * The minute the condition is met in the flip test: after the figure, so an excuse that held would show as a late nudge.
 * The stopped-claimant grace runs from the first idle tick, so a condition that flips while the holder is quiet moves the nudge with it.
 */
const FLIP = NUDGE_AT + 10;
const AUTHOR = "a11ign-ai-workers";
const ROW = 4711;
const SESSION = `worker-${ROW}`;
const PARENT = 4437;
const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];
const noGit = { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null };
/** A holder with an uncommitted file touched two minutes before the tick: work the gate can see, so `waitReading` has a tree to read. */
const withWork = { git: (_directory: string, commandArguments: string[]) => ({ status: 0, out: commandArguments[0] === "status" ? " M src/x.ts\n" : "" }), exists: () => true, mtime: () => T0 - 2 * MIN };

const WAITING = `Waiting-for: merged #${PARENT}`;

/** The claim record as `row-claim.ts` writes it, twenty minutes before T0: the holder has been quiet since it claimed. */
const claimComment = (): Comment => ({
  body: claimRecordComment({ session: SESSION, branch: `agent/x-${ROW}`, worktree: `../wt-${ROW}` }),
  createdAt: new Date(T0 - 20 * MIN).toISOString(), author: { login: AUTHOR },
});

/**
 * The facts the gate reads for a row's body wait: the referenced row, bare `#n`, in this repository.
 *
 * @param state the state the referenced row is in
 */
const factsOf = (state: "open" | "merged" | "closed"): WaitFacts => ({
  items: { [`#${PARENT}`]: { state, labels: [], resolvedAt: null, changedAt: null } }, releases: {},
});

function withDirectory<T>(body: DirectoryBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "claim-stall-waiting-for-"));
  try { return body(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
}

const entriesIn = (directory: string) => existsSync(join(directory, FAILURE_LEDGER_FILE)) ? parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8")) : [];

/**
 * The first minute the gate orders a nudge or a release for the holder.
 *
 * @param r the window run to read
 */
const firstOrderMinute = (r: ReturnType<typeof runWindow>) => r.orders.length === 0 ? null : r.orders[0].minute;

/**
 * One holder over the whole window, through the REAL tick and the REAL recorder. `facts` may be a function of the minute, for a condition that becomes true
 * while the holder is quiet. Returns each order with its minute, every reading the tick made with its minute, and the ledger's entries.
 *
 * @param options the row's body and the facts, the directory and the reads the tick makes
 * @param options.body the row's body, which may declare a wait
 * @param options.facts the facts about the referenced rows, or a function of the minute that gives them
 * @param options.directory the directory the failure ledger is written in
 * @param options.io the git and file reads the tick makes
 */
function runWindow({ body, facts, directory, io = noGit }: { body: string; facts: Facts | ((minute: number) => Facts); directory: string; io?: typeof noGit | typeof withWork; }) {
  const memory: Record<string, unknown> = {};
  const store = {
    // eslint-disable-next-line unicorn/prefer-structured-clone -- the read must come back as the disk gives it, and JSON is that disk: undefined values and functions are dropped
    read: () => JSON.parse(JSON.stringify(memory)),
    write: (_path: string, state: object) => { for (const k of Object.keys(memory)) delete memory[k]; Object.assign(memory, state); },
  };
  const comments = [claimComment()];
  const orders: TimedOrder[] = [];
  const readings: TimedReading[] = [];
  for (let minute = 0; minute <= HORIZON; minute++) {
    tickMinute({ minute, body, facts, directory, io, store, comments, orders, readings });
  }
  return { orders, readings, entries: entriesIn(directory) };
}

function tickMinute({ minute, body, facts, directory, io, store, comments, orders, readings }: { minute: number; body: string; facts: Facts | ((minute: number) => Facts); directory: string; io: typeof noGit | typeof withWork; store: { read: () => unknown; write: (path: string, state: object) => void; }; comments: Comment[]; orders: { minute: number; order: Order; }[]; readings: { minute: number; kind: string; waiting?: string; }[]; }): void {
  const logPath = join(directory, FAILURE_LEDGER_FILE);
  const seen: RecordedReading[] = [];
  const found = claimStallTick({
    rows: [{ number: ROW, title: `row ${ROW}`, body, blockedBy: { nodes: [] }, labels: ["in-progress", `session:${SESSION}`].map((name) => ({ name })) }],
    claimedComments: [{ number: ROW, comments }],
    openPrs: [], mergedPrs: null, io, repo: "/repo", now: T0 + minute * MIN, restartAt: null,
    agents: [...STANDING, { label: SESSION, status: "idle" }], stateDir: directory, ledger: () => "", log: () => undefined,
    read: store.read,
    write: store.write,
    waitFacts: typeof facts === "function" ? facts(minute) : facts,
    record: (tick: Parameters<typeof recordStalledNudges>[0]) => {
      seen.push(...(tick.readings as unknown as typeof seen));
      return recordStalledNudges({ ...tick, logPath, report: () => undefined });
    },
  } as never) as unknown as Order[];
  for (const order of found) orders.push({ minute, order });
  for (const { reading } of seen) readings.push({ minute, kind: reading.kind, waiting: reading.waiting });
}

test("#1183 an UNMET Waiting-for excuses the holder: read `waiting` naming the condition, no order, and no ledger line", () => withDirectory((directory) => {
  const windowRun = runWindow({ body: `Ready.\n\n${WAITING}\n`, facts: factsOf("open"), directory });
  assert.deepEqual(windowRun.orders, [], "no nudge and no release while the condition stands");
  assert.ok(windowRun.readings.length > 0, "the holder WAS read (not vacuous): the tick evaluated it every minute");
  const kinds = [...new Set(windowRun.readings.map((x) => `${x.kind}:${x.waiting}`))];
  assert.ok(windowRun.readings.every((x) => x.kind === "waiting" && x.waiting === `Waiting-for: merged #${PARENT}`),
    `every reading is \`waiting\` on the declared condition: ${JSON.stringify(kinds)}`);
  assert.deepEqual(windowRun.entries, [], "a holder that declared its wait writes NO claimed-worker-stalled line");
}));

test("#1183 a holder with work and an UNMET Waiting-for is read `waiting`, never released", () => withDirectory((directory) => {
  const windowRun = runWindow({ body: WAITING, facts: factsOf("open"), directory, io: withWork });
  assert.ok(windowRun.readings.length > 0, "read every minute");
  assert.ok(windowRun.readings.every((x) => x.kind === "waiting"), "the work it holds keeps it `waiting`, as it does for every declared wait");
  assert.deepEqual(windowRun.orders.filter((o) => o.order.release !== undefined), [], "and nothing is released");
}));

test("#1183 CONTROL: the same holder with NO Waiting-for line is nudged at the figure, and ledgered once it is released unanswered", () => withDirectory((directory) => {
  const windowRun = runWindow({ body: "Ready.\n", facts: factsOf("open"), directory });
  assert.equal(firstOrderMinute(windowRun), NUDGE_AT, "nudged at the figure: the stall clock, untouched by the wait");
  assert.equal(windowRun.entries.length, 1, "and the one unanswered nudge is one ledger line");
}));

test("#1183 the condition MET: the same row with the Waiting-for line is nudged at the SAME minute as the control, and ledgered the same", () => withDirectory((directory) => {
  const control = runWindow({ body: "Ready.\n", facts: factsOf("open"), directory: join(directory, "control") });
  const windowRun = runWindow({ body: WAITING, facts: factsOf("merged"), directory });
  assert.equal(firstOrderMinute(windowRun), firstOrderMinute(control), "nudged at the control's minute: a met condition lifts the excuse the same tick");
  assert.equal(windowRun.entries.length, 1, "and the unanswered nudge is ledgered as the control's is");
}));

test("#1183 a condition that becomes TRUE while the holder is quiet lifts the excuse the same tick it flips", () => withDirectory((directory) => {
  const windowRun = runWindow({ body: WAITING, facts: (minute) => factsOf(minute < FLIP ? "open" : "merged"), directory });
  assert.equal(firstOrderMinute(windowRun), FLIP + NUDGE_AT, "nudged the grace after the flip, which is when the holder is first read idle");
  assert.ok(FLIP > NUDGE_AT, "the flip is after the figure, so the excuse is what held the nudge back");
  assert.ok(windowRun.readings.filter((x) => x.minute < FLIP).every((x) => x.kind === "waiting"), "read `waiting` for every minute before the flip");
}));

test("#1183 an UNKNOWN condition (manual, an unread reference, an unreadable line, no facts) is nudged at the figure, as if no line were written", () => {
  const cases: [string, Facts][] = [
    ["Waiting-for: a human to say so", factsOf("open")],
    [`Waiting-for: merged #${PARENT + 1}`, factsOf("open")],
    ["Waiting-for: ???", factsOf("open")],
    [WAITING, null],
  ];
  for (const [body, facts] of cases) {
    withDirectory((directory) => {
      const windowRun = runWindow({ body, facts, directory });
      assert.equal(firstOrderMinute(windowRun), NUDGE_AT, `\`${body}\` with ${facts === null ? "no facts" : "the facts it cannot read"} is NOT an excuse`);
      assert.ok(windowRun.readings.every((x) => x.kind !== "waiting"), `\`${body}\` is never read as \`waiting\``);
    });
  }
});
