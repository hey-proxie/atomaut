// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh`, `herdr` or `git` is run; the rows, pull requests, listing and clock are fixtures, and the only file written is the failure ledger of a temporary directory (a11ign/agent-org#458)
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claimStallTick } from "../work-gate/claim-stall-tick.ts";
import { claimRecordComment } from "../row-claim-program.ts";
import { CLAIMED_WORKER_STALLED, recordStalledNudges, stalledNudgeEvents } from "./claim-stall.ts";
import { STALL_INTERVAL_MS, STALL_UNTOLD_RELEASE_MS } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { FAILURE_LEDGER_FILE, parseFailureLedger, repeatsIn } from "../failures/failure-ledger.ts";
import { WORKER_STATE_DIR, writeDeclaration, type Declaration } from "../agents/worker-state.ts";
import { IDLE_CLAIMANT_MINUTES, STOPPED_CLAIMANT_MINUTES, WAIT_FIELDS, idleClaimantReading, isStoppedHolder, stoppedNudgePrompt } from "./idle-claimant.ts";
import { FLAG_REGISTRY } from "../flags/machinery-flag.ts";
import { CANARY_STATE_FILE } from "../org-health/claim-and-tick-readings.ts";
import { StallMemory } from "../claim-stall/stall-memory.test.support.ts";

const MIN = 60_000;
const T0 = Date.parse("2026-10-10T09:00:00Z");
const STOPPED_MINUTES = STOPPED_CLAIMANT_MINUTES;
const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];
const listing = (workers: Record<string, string>) => [...STANDING, ...Object.entries(workers).map(([label, status]) => ({ label, status }))];

const noGit = { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null };
/**
 * The claim record exactly as `row-claim.ts` writes it, made `minutesBefore` before T0. It is young (20 minutes by default), so the 45-minute no-progress clock is never the cause of a nudge.
 * @param row the row the claim is on
 * @param session the worker that holds the claim
 * @param options the claim's age and its reason for having no branch
 * @param options.minutesBefore how many minutes before T0 the claim was made
 * @param options.nothing the reason of a `Claimed-nothing:` claim, or null for a claim with a branch
 */
const claimed = (row: number, session: string, { minutesBefore = 20, nothing = null as string | null } = {}) => ({ number: row, comments: [{
  body: claimRecordComment({ session, ...(nothing === null ? { branch: `agent/x-${row}`, worktree: `../wt-${row}` } : { nothing }) }),
  createdAt: new Date(T0 - minutesBefore * MIN).toISOString(), author: { login: "a11ign-ai-workers" } }] });
const rowOf = (number: number, session: string, { body = "", labels = [] as string[] } = {}) => ({ number, title: `row ${number}`, body, blockedBy: { nodes: [] },
  labels: ["in-progress", `session:${session}`, ...labels].map((name) => ({ name })) });
/**
 * An open pull request of the claim's branch. `pending` is a check run still in progress, which the gate reads from the rollup (it recomputes `checksPending` itself).
 * @param options the pull request's state
 * @param options.pending whether a check run is still in progress
 */
const prOf = ({ pending = false } = {}) => ({ number: 9000 + 4001, headRefName: "agent/x-4001", reviewDecision: "REVIEW_REQUIRED", labels: [],
  statusCheckRollup: [pending
    ? { name: "gate", status: "IN_PROGRESS", startedAt: "2026-10-10T08:50:00Z", completedAt: "0001-01-01T00:00:00Z" }
    : { name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-10T08:50:00Z", completedAt: "2026-10-10T08:55:00Z" }] });

import type { Body, DirectoryBody, Order } from "./idle-claimant-stopped.types.ts";
type Fixture = { rows?: ReturnType<typeof rowOf>[]; comments?: ReturnType<typeof claimed>[]; prs?: object[]; workers?: Record<string, string>; stateDir?: string;
  record?: Parameters<typeof claimStallTick>[0]["record"]; log?: string[] };

/**
 * One worker (`worker-9`, row 4001) idle at every tick, a claim with a branch, no pull request, no wait: the case the row names.
 * @param over the parts of the scene to replace
 */
const fixture = (over: Fixture = {}): Required<Pick<Fixture, "rows" | "comments" | "prs" | "workers" | "stateDir">> & Fixture => ({
  rows: [rowOf(4001, "worker-9")], comments: [claimed(4001, "worker-9")], prs: [], workers: { "worker-9": "idle" }, stateDir: "/state", ...over });
/** A holder that went quiet `minutesBefore` minutes before the tick, with no pull request. */
const stale = (minutesBefore: number) => fixture({ comments: [claimed(4001, "worker-9", { minutesBefore })], workers: { "worker-9": "working" } });

/**
 * {@link rawTickAt} without the release orders: the nudges, which is what the cases about WHEN a holder is nudged count.
 * @param minutes the minutes after T0 of the tick
 * @param f the fixture the tick runs over
 * @param memory the nudge memory the tick reads and writes
 */
const tickAt = (minutes: number, f: ReturnType<typeof fixture>, memory: StallMemory): Order[] => rawTickAt(minutes, f, memory).filter((o) => o.release === undefined);
/**
 * A tick at `minutes` after T0 over the fixture, with the nudge memory in `memory`, which survives between calls as the state file does: EVERY order, a release's too.
 * @param minutes the minutes after T0 of the tick
 * @param scene the fixture the tick runs over
 * @param memory the nudge memory, which survives between calls
 */
function rawTickAt(minutes: number, scene: ReturnType<typeof fixture>, memory: StallMemory): Order[] {
  return claimStallTick({ rows: scene.rows, claimedComments: scene.comments, openPrs: scene.prs, mergedPrs: null, io: noGit, repo: "/repo",
    now: T0 + minutes * MIN, restartAt: null, agents: listing(scene.workers), stateDir: scene.stateDir, ledger: () => "", log: (line: string) => { scene.log?.push(line); },
    read: () => memory.read(), write: (_path: string, state: object) => memory.write(state),
    ...(scene.record === undefined ? {} : { record: scene.record }) } as never) as unknown as Order[];
}
test("the figure is the row's: measured, at most 10 minutes, below the 30-minute idle clock, which stays beside the 120-minute no-progress clock", () => {
  assert.equal(STOPPED_MINUTES, 10);
  assert.ok(STOPPED_MINUTES <= 10 && STOPPED_MINUTES < IDLE_CLAIMANT_MINUTES);
  assert.equal(IDLE_CLAIMANT_MINUTES, 30, "N is the chairman's 30 (a11ign#4957 cause 3, agent-org#860)");
  assert.equal(STALL_INTERVAL_MS, 120 * MIN, "and so is the no-progress clock");
});

test("a claimed worker idle for two ticks with no PR and no wait field is nudged AT the figure and not before", () => {
  const memory = new StallMemory();
  const scene = fixture();
  assert.deepEqual(tickAt(0, scene, memory), [], "the first idle tick only starts the clock");
  assert.deepEqual(memory.read()[4001], { session: "worker-9", idleSince: T0 }, "and remembers it, which is the second tick's evidence");
  for (let m = 1; m < STOPPED_MINUTES; m++) assert.deepEqual(tickAt(m, scene, memory), [], `${m} minutes idle: not yet`);
  const [order] = tickAt(STOPPED_MINUTES, scene, memory);
  assert.equal(order.cause, "claim-stalled");
  assert.equal(order.session, "worker-9");
  assert.match(order.prompt, /CONTINUE NOW/);
  assert.match(order.prompt, /YOU STOPPED MID-TASK/);
});

test("twin of the above: nothing before two ticks -- an idle worker seen ONCE, long after its claim, is not nudged", () => {
  assert.deepEqual(tickAt(STOPPED_MINUTES + 30, fixture(), new StallMemory()), [], "no idle run behind this reading: it starts the clock");
  assert.equal(nudgedAt(fixture(), STOPPED_MINUTES + 5)[0], STOPPED_MINUTES, "the control: the same worker ticked every minute is nudged at M");
});

test("`done` is as stopped as `idle`; `blocked`, `unknown` and a partial listing are not read as stopped (twin: idle)", () => {
  assert.equal(nudgedAt(fixture({ workers: { "worker-9": "done" } }), STOPPED_MINUTES + 5)[0], STOPPED_MINUTES);
  assert.deepEqual(nudgedAt(fixture({ workers: { "worker-9": "blocked" } }), STOPPED_MINUTES + 5), []);
  assert.deepEqual(nudgedAt(fixture({ workers: { "worker-9": "unknown" } }), STOPPED_MINUTES + 5), []);
  const partial = fixture();
  const orders = claimStallTick({ rows: partial.rows, claimedComments: partial.comments, openPrs: [], mergedPrs: null, io: noGit, repo: "/repo", now: T0 + STOPPED_MINUTES * MIN,
    restartAt: null, agents: [{ label: "worker-9", status: "idle" }], stateDir: "/state", ledger: () => "", log: () => undefined,
    read: () => ({ 4001: { session: "worker-9", idleSince: T0 } }), write: () => undefined } as never) as unknown as Order[];
  assert.deepEqual(orders.filter((o) => o.release === undefined), [], "a listing that lacks the standing panes is not the whole org");
});

/**
 * A state directory holding `worker-9`'s declaration, made `minutesBefore` T0 (the claim is 20 minutes old, so 5 is a declaration made after it).
 * @param declaration the declaration, without its session and time
 * @param options the declaration's age
 * @param options.minutesBefore how many minutes before T0 it was made
 */
function declaredIn(declaration: Omit<Declaration, "session" | "at">, { minutesBefore = 5 } = {}): string {
  const directory = mkdtempSync(join(tmpdir(), "idle-claimant-stopped-declared-"));
  writeDeclaration(`${directory}/${WORKER_STATE_DIR}`, { session: "worker-9", at: T0 - minutesBefore * MIN, ...declaration });
  return directory;
}

function runThenRemove<T>(directory: string, body: Body<T>): T {
  try { return body(); } finally { rmSync(directory, { recursive: true, force: true }); }
}

function assertOpenPrNeverNudged(pr: ReturnType<typeof prOf>, waiting: string): void {
  const declaredNothing = fixture({ prs: [pr] });
  assert.deepEqual(nudgedWith({ prs: [pr], stateDir: waiting }), [], "declared, still pending: the wait the worker named");
  assert.deepEqual(nudgedAt(declaredNothing, 60), [], "agent-org#805: the same pending PR with nothing declared is not nudged either -- the row's invariant is the open pull request");
  assert.deepEqual(nudgedWith({ prs: [prOf()], stateDir: waiting }), [], "agent-org#805: the declaration outliving its condition does not change that an open pull request is never nudged");
}

function assertCanaryTwinsWithDirectories(flag: string, named: ReturnType<typeof rowOf>[]): void {
  const directories: string[] = [];
  const canary = (over?: Parameters<typeof canaryIn>[1]) => { const directory = canaryIn(flag, over); directories.push(directory); return directory; };
  try {
    assertCanaryTwins(named, canary);
  } finally {
    for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  }
}

function assertCanaryTwins(named: ReturnType<typeof rowOf>[], canary: (over?: Parameters<typeof canaryIn>[1]) => string): void {
  const watched = fixture({ rows: named, stateDir: canary() });
  const memory = new StallMemory();
  const orders: Order[] = [];
  for (let m = 0; m < 50; m++) orders.push(...rawTickAt(m, watched, memory));
  assert.deepEqual(orders, [], "the canary is inside its hour: the holder waits on it, so no nudge and no release, at any tick of the hour");
  assert.deepEqual(nudgedWith({ rows: named, stateDir: canary({ verdict: "passed" }) })[0], STOPPED_MINUTES, "the control: the hour is decided (`passed`), so the holder is nudged at M");
  assert.deepEqual(nudgedWith({ rows: named, stateDir: canary({ onAt: T0 - 61 * MIN }) })[0], STOPPED_MINUTES, "the hour is over: the window is one hour from `onAt`");
  assert.deepEqual(nudgedWith({ rows: named, stateDir: canary({ on: false }) })[0], STOPPED_MINUTES, "the flag is OFF, so the canary watches nothing");
  assert.deepEqual(nudgedWith({ rows: [rowOf(4001, "worker-9", { body: "Nothing about the canary." })], stateDir: canary() })[0], STOPPED_MINUTES, "the row names no flag");
  assert.deepEqual(nudgedWith({ rows: named, stateDir: canary({ raw: "not json" }) })[0], STOPPED_MINUTES, "a canary file that cannot be read never excuses a quiet holder");
}

/** The minutes, from 0 to an hour, at which the fixture built from `over` nudges. */
const nudgedWith = (over: Fixture = {}) => nudgedAt(fixture(over), 60);
/**
 * The minutes, one per tick a minute apart from 0 to `until`, at which this fixture nudges.
 * @param scene the fixture the ticks run over
 * @param until the last minute ticked
 */
function nudgedAt(scene: ReturnType<typeof fixture>, until = 60): number[] {
  const memory = new StallMemory();
  const at: number[] = [];
  for (let m = 0; m <= until; m++) if (tickAt(m, scene, memory).length > 0) at.push(m);
  return at;
}

test("NEGATIVE CONTROL (#460, withdrawn for an open PR by agent-org#805): an open PR of the holder's is never nudged, pending or declared; its no-PR twin is nudged at M", () => {
  const pr = prOf({ pending: true });
  const waiting = declaredIn({ state: "waiting-ci", pr: { number: pr.number } });
  runThenRemove(waiting, () => assertOpenPrNeverNudged(pr, waiting));
  assert.deepEqual(nudgedWith().slice(0, 1), [STOPPED_MINUTES], "and the no-PR twin of all of them is nudged at M");
});

/**
 * A state directory holding the canary's file, with `flag` switched `on` and its hour starting at `onAt` (ten minutes before T0 by default), its verdict as given.
 * @param flag the machinery flag the canary watches
 * @param options the canary's reading of that flag
 * @param options.on whether the flag is on
 * @param options.onAt when the canary's hour opened
 * @param options.verdict the canary's verdict, or null when undecided
 * @param options.raw text written to the file in place of the JSON state, or null
 */
function canaryIn(flag: string, { on = true, onAt = T0 - 10 * MIN, verdict = "watching" as string | null, raw = null as string | null } = {}): string {
  const directory = mkdtempSync(join(tmpdir(), "idle-claimant-stopped-canary-"));
  const state = { flags: { [flag]: { on, signals: [], onAt, verdict, decidedAt: null, readings: [], incident: null } }, samples: [], memo: {} };
  writeFileSync(`${directory}/${CANARY_STATE_FILE}`, raw ?? JSON.stringify(state));
  return directory;
}

test("CANARY HOUR (agent-org#1389): a claimed holder idle while the canary is still watching the flag its row names is WAITING and not nudged; its twins -- the hour decided, the hour over, the flag off, the row silent, an unreadable file -- are nudged at M", () => {
  const FLAG = FLAG_REGISTRY[0];
  const named = [rowOf(4001, "worker-9", { body: `Flips \`${FLAG}\` on for the canary.` })];
  assertCanaryTwinsWithDirectories(FLAG, named);
});

test("`canary-hour` is a field the idle reading names: a holder whose wait kind is the canary's reads waiting with that field", () => {
  assert.deepEqual(idleClaimantReading({ session: "worker-9", built: true, waitKinds: ["canary-hour"] }, { now: T0, agents: listing({ "worker-9": "idle" }), idleSince: null }),
    { kind: "waiting", fields: ["canary-hour"] });
});

function unreadableStateDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "idle-claimant-stopped-unreadable-"));
  writeFileSync(`${directory}/${WORKER_STATE_DIR}`, "a file where the directory should be");
  return directory;
}

test("REGIME OFF: a state directory that cannot be READ (not merely empty) leaves the 45-minute rules in force, because absence is not proof", () => {
  const unreadable = unreadableStateDirectory();
  try {
    assert.deepEqual(nudgedWith({ prs: [prOf({ pending: true })], stateDir: unreadable }), [], "could not ask: a pending check is a wait, as before");
    assert.deepEqual(nudgedWith({ prs: [prOf()], stateDir: unreadable }), [], "and an open PR is never nudged (agent-org#805), whichever rules apply");
  } finally {
    rmSync(unreadable, { recursive: true, force: true });
  }
});

test("a `working` worker is NOT nudged, however long; the twin is the same worker idle", () => {
  assert.deepEqual(nudgedWith({ workers: { "worker-9": "working" } }), []);
  assert.equal(nudgedWith()[0], STOPPED_MINUTES);
});

test("a declared wait field clears it: every row field in idle-claimant's own table (twin: no field)", () => {
  const rowKinds = Object.entries(WAIT_FIELDS).filter(([, field]) => field.on === "row").map(([kind]) => kind);
  assert.ok(rowKinds.length >= 5, "the table has its row kinds, so this is not an empty loop");
  const waiting = [
    fixture({ rows: [rowOf(4001, "worker-9", { body: "Not-before: 2099-01-01" })] }),
    fixture({ rows: [rowOf(4001, "worker-9", { labels: ["needs:chairman"] })] }),
    fixture({ rows: [rowOf(4001, "worker-9", { labels: ["answer:product-manager"] })] }),
  ];
  for (const f of waiting) assert.deepEqual(nudgedAt(f, 60), [], JSON.stringify(f.rows[0].labels));
  assert.equal(nudgedWith()[0], STOPPED_MINUTES, "the control: the same row with none");
});

test("a `Claimed-nothing:` claim is not on the stopped clock (it is idle at its prompt by design); the twin names a branch", () => {
  const nothing = fixture({ comments: [claimed(4001, "worker-9", { nothing: "reading, no git object" })] });
  assert.deepEqual(nudgedAt(nothing, STOPPED_MINUTES + 5), []);
  assert.equal(nudgedAt(fixture(), STOPPED_MINUTES + 5)[0], STOPPED_MINUTES);
});

test("the no-progress clock stays: a `working` holder whose claim moved nothing for 120 minutes is nudged by it, in its own words; at 100 it is not (twin)", () => {
  const orders = tickAt(0, stale(STALL_INTERVAL_MS / MIN + 10), new StallMemory());
  assert.equal(orders.length, 1, "nothing moved for longer than the interval: nudged by the clock, not by the stopped figure");
  assert.doesNotMatch(orders[0].prompt, /YOU STOPPED MID-TASK/);
  assert.deepEqual(tickAt(0, stale(100), new StallMemory()), [], "the control: the same holder inside the interval");
});

test("the order is told apart by its facts: isStoppedHolder is the one definition the reading and the text both ask", () => {
  assert.equal(isStoppedHolder({ built: true, prs: [] }), true);
  assert.equal(isStoppedHolder({ built: true }), true);
  assert.equal(isStoppedHolder({ built: true, prs: [{ number: 1 }] as never }), false);
  assert.equal(isStoppedHolder({ built: false, prs: [] }), false);
  assert.equal(isStoppedHolder({ prs: [] }), false, "a caller that does not say is N's, as it was");
  const text = stoppedNudgePrompt({ row: 4001, branch: "agent/x-4001", idleMinutes: 10, releaseMinutes: 45, canRelease: true });
  const rowFields = Object.values(WAIT_FIELDS).filter((w) => w.on === "row");
  for (const field of rowFields) assert.ok(text.includes(field.spelling), `spells ${field.spelling}`);
  assert.match(text, /RELEASED/);
  assert.doesNotMatch(stoppedNudgePrompt({ row: 4001, branch: null, idleMinutes: 10, releaseMinutes: 45, canRelease: false }), /RELEASED/);
});

/**
 * The minutes after a nudge at which an undelivered one (the `ledger: () => ""` of this fixture) releases its claim. That release, not the nudge, writes the ledger line, since a nudge that brought the holder back is the guard working.
 */
const UNTOLD_RELEASE_MINUTES = STALL_UNTOLD_RELEASE_MS / MIN;

function withDirectory<T>(body: DirectoryBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "idle-claimant-stopped-"));
  try { return body(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
}
const ledgerOf = (directory: string) => parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8"));
const noLedger = (directory: string) => assert.throws(() => readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8"), /ENOENT/);

test("a fresh nudge appends NOTHING; the release after it appends one `claimed-worker-stalled` line, ref `<session>/#<row>/<nudge time>`, and the ticks after it none", () => withDirectory((directory) => {
  const scene = fixture({ stateDir: directory });
  const memory = new StallMemory();
  for (let m = 0; m < STOPPED_MINUTES; m++) tickAt(m, scene, memory);
  assert.equal(tickAt(STOPPED_MINUTES, scene, memory).length, 1, "the nudge is sent");
  noLedger(directory);
  tickAt(STOPPED_MINUTES + 1, scene, memory);
  tickAt(STOPPED_MINUTES + UNTOLD_RELEASE_MINUTES - 1, scene, memory);
  noLedger(directory);
  assert.equal(rawTickAt(STOPPED_MINUTES + UNTOLD_RELEASE_MINUTES, scene, memory).filter((o) => o.release !== undefined).length, 1, "the claim is released: nothing moved after the nudge");
  assert.deepEqual(ledgerOf(directory), [{ classKey: CLAIMED_WORKER_STALLED, at: T0 + (STOPPED_MINUTES + UNTOLD_RELEASE_MINUTES) * MIN, ref: `worker-9/#4001/${T0 + STOPPED_MINUTES * MIN}` }],
    "the ref names the NUDGE's time, which is the wake ledger's key, and not the tick the release was read on");
  tickAt(STOPPED_MINUTES + UNTOLD_RELEASE_MINUTES + 1, scene, memory);
  assert.equal(ledgerOf(directory).length, 1, "the following ticks are not a second event");
}));

test("two unanswered nudges for different rows read back as ONE repeat of the class through `repeatsIn`; one alone is not (twin)", () => withDirectory((directory) => {
  const two = fixture({ stateDir: directory, rows: [rowOf(4001, "worker-9"), rowOf(4002, "worker-10")], comments: [claimed(4001, "worker-9"), claimed(4002, "worker-10")],
    workers: { "worker-9": "idle", "worker-10": "idle" } });
  const memory = new StallMemory();
  for (let m = 0; m <= STOPPED_MINUTES + UNTOLD_RELEASE_MINUTES; m++) tickAt(m, two, memory);
  const entries = ledgerOf(directory);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map((entry) => entry.ref).toSorted((a, b) => (a < b ? -1 : Number(a > b))), [`worker-10/#4002/${T0 + STOPPED_MINUTES * MIN}`, `worker-9/#4001/${T0 + STOPPED_MINUTES * MIN}`]);
  assert.deepEqual(repeatsIn(entries, { windowMs: 24 * 60 * MIN }).map((r) => [r.classKey, r.refs.length]), [[CLAIMED_WORKER_STALLED, 2]]);
  assert.deepEqual(repeatsIn(entries.slice(0, 1), { windowMs: 24 * 60 * MIN }), [], "the control: one unanswered nudge is an event and not a repeat");
}));

test("a holder with an open pull request is never nudged or released (agent-org#805, #2999), and its no-PR twin is nudged by the idle clock; a `working` worker is not nudged at all", () => withDirectory((directory) => {
  const memory = new StallMemory();
  const pr = fixture({ stateDir: directory, prs: [prOf()] });
  const nudges = new Set<string>();
  for (let m = 0; m <= IDLE_CLAIMANT_MINUTES + UNTOLD_RELEASE_MINUTES; m++) for (const o of tickAt(m, pr, memory)) nudges.add(o.causeKey);
  assert.equal(nudges.size, 0, "an open pull request of the holder's types no order at all, nudge or release");
  noLedger(directory);
  withDirectory((twinDirectory) => {
    const twinMemory = new StallMemory();
    const twin = fixture({ stateDir: twinDirectory });
    const twinNudges = new Set<string>();
    for (let m = 0; m <= IDLE_CLAIMANT_MINUTES + UNTOLD_RELEASE_MINUTES; m++) for (const o of tickAt(m, twin, twinMemory)) twinNudges.add(o.causeKey);
    assert.equal(twinNudges.size, 1, "the control: the same holder with NO pull request IS nudged, so the empty result above is not a holder nobody nudged");
  });
  withDirectory((other) => {
    const working = fixture({ stateDir: other, workers: { "worker-9": "working" } });
    const mem = new StallMemory();
    for (let m = 0; m <= STOPPED_MINUTES + 5; m++) tickAt(m, working, mem);
    noLedger(other);
  });
}));

test("a refused append is REPORTED and does not throw out of the tick: the release is still ordered", () => withDirectory((directory) => {
  mkdirSync(join(directory, FAILURE_LEDGER_FILE));
  const reported: string[] = [];
  const scene = fixture({ stateDir: directory, log: [], record: (tick) => recordStalledNudges({ ...tick, report: (line) => { reported.push(line); } }) });
  const memory = new StallMemory();
  for (let m = 0; m <= STOPPED_MINUTES; m++) tickAt(m, scene, memory);
  const orders = rawTickAt(STOPPED_MINUTES + UNTOLD_RELEASE_MINUTES, scene, memory);
  assert.equal(orders.filter((o) => o.release !== undefined).length, 1, "the order the tick exists to send is not lost to the recorder");
  assert.ok(reported.some((line) => line.includes("NOT RECORDED") && line.includes(`worker-9/#4001/${T0 + STOPPED_MINUTES * MIN}`)), `the refusal is said: ${JSON.stringify(reported)}`);
}));

const UNANSWERED = { kind: "release", why: "stalled", nudgedAt: T0 - 30 * MIN };

test("a recorder that itself throws is caught by recordStalledNudges and said (the twin is the same call with a working recorder)", () => {
  const readings = [{ facts: { session: "worker-9", row: 4001 }, reading: UNANSWERED }] as never;
  const said: string[] = [];
  const result = recordStalledNudges({ readings, now: T0, logPath: "/nowhere/x", report: (line) => { said.push(line); }, record: () => { throw new Error("disk is on fire\nsecond line"); } });
  assert.deepEqual({ appended: result.appended, refused: result.refused }, { appended: 0, refused: "disk is on fire" });
  assert.equal(said.length, 1);
  assert.match(said[0], /NOT RECORDED: disk is on fire/);
  const appended: string[] = [];
  const fine = recordStalledNudges({ readings, now: T0, logPath: "/nowhere/x", report: () => undefined,
    record: ({ events }) => { appended.push(...events.map((entry) => entry.ref)); return { appended: events.length, skipped: 0, refused: null }; } });
  assert.equal(fine.appended, 1);
  assert.deepEqual(appended, [`worker-9/#4001/${T0 - 30 * MIN}`]);
});

test("only an UNANSWERED nudge is an event: a stalled release that names its nudge; `nudge`, `nudged`, `moving`, `idle-watch`, another release and a nudge-less one make none", () => {
  const facts = { session: "worker-9", row: 4001 };
  const kinds = [{ kind: "nudge" }, { kind: "nudged", nudgedAt: T0 - 30 * MIN }, { kind: "release", why: "merged", nudgedAt: null }, { kind: "release", why: "stalled", nudgedAt: null },
    { kind: "moving" }, { kind: "idle-watch" }, { kind: "pr-owned" }, { kind: "waiting" }];
  assert.deepEqual(stalledNudgeEvents(kinds.map((reading) => ({ facts, reading })) as never, T0), [], "the control's twin is the line below: the same fixture, one more reading");
  const events = stalledNudgeEvents([...kinds, UNANSWERED].map((reading) => ({ facts, reading })) as never, T0);
  assert.deepEqual(events, [{ classKey: CLAIMED_WORKER_STALLED, ref: `worker-9/#4001/${T0 - 30 * MIN}`, at: T0 }]);
  assert.deepEqual(stalledNudgeEvents(undefined, T0), []);
});
