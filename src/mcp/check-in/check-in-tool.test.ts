/** `check_in`: the whole of a check-in in one read, each part answering although another does not. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import { A11_232, A11_256_ASK, healthOf, MINUTE, NOW, queueOf, REAL_CASES } from "../board/board-cases.test.support.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes, Work } from "../board/fake-board.test.support.types.ts";
import { oneLine } from "../cap.ts";
import { checkInTools, PART_MS } from "./check-in-tool.ts";
import type { AsksJson, CheckInRecordJson, HeldFindingsJson, HeldPullsJson,PaperworkHoldsJson, TimedWork, TimerDone, TriageJson, TrimmedHeldPullsJson, WaitingRoundsJson } from "./check-in-tool.types.ts";

const GB = 1024 ** 3;
const SINCE = NOW - 20 * MINUTE;
const PULL = "https://github.com/a11ign/agent-org/pull/2017";
const HOST = {
  load: [17.2, 15.1, 12.4], cores: 16, services: [],
  update: { kind: "status", status: { checkedAt: new Date(NOW - 7 * MINUTE).toISOString(), channel: "release", installed: "v0.364.3", latest: "v0.365.0", latestSince: "2026-12-04T15:00:00Z" } },
  pressure: { state: "busy", psi: { memory: { some: { avg10: 0 } }, cpu: { some: { avg10: 41.25 } }, io: { some: { avg10: 3 } } }, availableBytes: 12 * GB, totalBytes: 64 * GB, swapUsedBytes: 0, swapTotalBytes: 0, load: 17, cores: 16, services: [], held: [], frozen: [] },
} as unknown as HostRead;

const CHANGES = {
  changes: [
    { key: "A11-600", kind: "started", model: "opus", effort: "high", instance: null, at: NOW - 15 * MINUTE },
    { key: "A11-231", kind: "finished", outcome: "crashed", reason: "fetch failed", at: NOW - 10 * MINUTE },
    { key: "A11-390", kind: "merged", url: PULL, at: NOW - 8 * MINUTE },
    { key: "A11-601", kind: "needs-you", reason: "round cap reached", at: NOW - 2 * MINUTE },
  ],
  latest: { "A11-256": { at: NOW - 14 * MINUTE, what: "working note" } },
};

const ERRORS = { since: SINCE, failedUnits: [], errors: Array.from({ length: 7 }, (_, n) => ({ host: "box", unit: "a.service", kind: `k${n}`, total: 9 - n, example: `error ${n}` })) };

const ROUTES: Routes = {
  "GET /api/queue": queueOf(REAL_CASES),
  "GET /api/health": healthOf({}),
  "GET /api/session-asks": { at: NOW, asks: [A11_256_ASK] },
  "GET /api/board-signals": { at: NOW, signals: [] },
  "GET /api/filings?state=held&triage=1": { at: NOW, state: "held", groups: [] },
  "GET /api/host": HOST,
  [`GET /api/run-changes?since=${SINCE}`]: CHANGES,
  [`GET /api/monitoring/errors?since=${SINCE}`]: ERRORS,
  "GET /api/budget": { runs: 1, leases: [] },
  "GET /api/pulls/unqueued": { repositories: [] },
  "GET /api/pulls/held": { pulls: [] },
  "GET /api/checks-here": { checks: [] },
};

const toolOf = (board: BoardClient) => checkInTools({ board, now: () => NOW })[0];
const callWith = (routes: Routes, arguments_: Record<string, unknown>) => toolOf(fakeBoard(routes)).call(arguments_);
const call = (arguments_: Record<string, unknown> = {}) => callWith(ROUTES, arguments_);
const textOf = async (routes: Routes, arguments_: Record<string, unknown> = {}) => {
  const answer = await callWith(routes, arguments_);
  return answer.text;
};

test("the check-in says the lanes, what changed, the runs, what cannot start, the host and the errors, in that order", async () => {
  const { text, isError } = await call();
  assert.equal(isError, undefined);
  const heads = ["needs you: ", "Since 17:40Z:", "Under way (1):", "Cannot start (1):", "Host: load 17.2", "Errors since 17:40Z"];
  const places = heads.map((head) => text.indexOf(head));
  assert.ok(places.every((place) => place >= 0), text);
  assert.deepEqual(places, places.toSorted((a, b) => a - b), text);
});

test("an item that needs a person is given whole, with what acts on it", async () => {
  const long = `${"which of these? ".repeat(30)}Options: keep it, or drop it`;
  const text = await textOf({ ...ROUTES, "GET /api/session-asks": { at: NOW, asks: [{ ...A11_256_ASK, ask: long }] } });
  assert.match(text, /needs you: 1 · watching: \d+ · health: 0 · held filings: 0/);
  assert.ok(text.includes(`A11-256`) && text.includes("Options: keep it, or drop it"), text);
  assert.ok(text.includes('-> answer_session_ask(key: "A11-256"'), text);
});

test("however long a question is and however many there are, each that needs a person is given to its last word", async () => {
  const asks = Array.from({ length: 6 }, (_, at) => ({ ...A11_256_ASK, key: `A11-${300 + at}`, ask: `${"which of these? ".repeat(250)}The last word of ${at}.` }));
  const text = await textOf({ ...ROUTES, "GET /api/session-asks": { at: NOW, asks } });
  for (const { ask } of asks) assert.ok(text.includes(ask), ask.slice(-20));
});

test("each change is one line: started, finished with its outcome, merged and handed to a person", async () => {
  const text = await textOf(ROUTES);
  assert.ok(text.includes([
    "Since 17:40Z:",
    "- 17:45Z A11-600 started (opus high)",
    "- 17:50Z A11-231 finished: crashed: fetch failed",
    "- 17:52Z A11-390 merged a11ign/agent-org #2017",
    "- 17:58Z A11-601 needs a person: round cap reached",
  ].join("\n")), text);
});

test("a run under way says its title, status, how long since it did something and what it waits for", async () => {
  assert.match(await textOf(ROUTES), /- A11-256 the ticket A11-256 \[[a-z-]+\], last did something 14 min ago; waits for: waits on the session/);
});

test("a queued run that cannot start says why, and one that only waits its turn is left out", async () => {
  assert.match(await textOf(ROUTES), /Cannot start \(1\):\n- A11-232: /);
  const free = { ...A11_232, blockers: [] };
  assert.doesNotMatch(await textOf({ ...ROUTES, "GET /api/queue": queueOf([free]) }), /Cannot start/);
});

test("the host says its load, its pressure and of what, its free memory, the version and the newer release", async () => {
  const text = await textOf(ROUTES);
  assert.match(text, /Pressure: busy \(stalled: cpu 41\.3%, io 3%\); 12\.0 of 64\.0 GB free/);
  assert.match(text, /Version: v0\.364\.3 deployed, newest release v0\.365\.0/);
});

test("HEY-690: check_in says that the line for GitHub's jobs holds new tickets, with the figures", async () => {
  const organisation = { attemptedAt: NOW, readAt: NOW, isHolding: true, figures: { running: 20, waiting: 108, longestMs: 35 * MINUTE, judgedMs: 35 * MINUTE } };
  const host = { ...HOST, githubLine: { organisations: { a11ign: organisation }, repositories: {}, minutes: 15 } };
  assert.match(await textOf({ ...ROUTES, "GET /api/host": host }), /\nGitHub a11ign: 20 jobs running, 108 waiting, the longest for 35 min: no new ticket starts there/);
});

test("at most five errors are listed", async () => {
  const text = await textOf(ROUTES);
  assert.ok(text.includes("error 4") && !text.includes("error 5"), text);
});

test("HEY-592: errors that are one host's own because the store was out of reach say so", async () => {
  const stood = { ...ERRORS, ownHost: "agents", storeDown: "down" };
  const text = await textOf({ ...ROUTES, [`GET /api/monitoring/errors?since=${SINCE}`]: stood });
  assert.match(text, /Errors since 17:40Z \(agents's own journal only: the monitoring store could not be reached\):/);
});

test("a quiet board answers the lanes and the host, and leaves the empty parts out", async () => {
  const quiet = { ...ROUTES, "GET /api/queue": queueOf([]), "GET /api/session-asks": { at: NOW, asks: [] },
    [`GET /api/run-changes?since=${SINCE}`]: { changes: [], latest: {} }, [`GET /api/monitoring/errors?since=${SINCE}`]: { ...ERRORS, errors: [] } };
  const text = await textOf(quiet);
  assert.match(text, /^needs you: 0 · watching: 0 · health: 0 · held filings: 0\n/);
  assert.doesNotMatch(text, /Since |Under way|Cannot start|Errors/);
});

test("HEY-609: the check-in counts the gathered findings beside the held filings, and only when there are some", async () => {
  const gathered = { id: "found:A11-1:aa", title: "page 18141", why: "gathered", rule: "saved page", escalation: null, since: NOW, state: "held", members: [{ id: "found:A11-1:aa", runKey: "A11-1", title: "page 18141" }] };
  const text = await textOf({ ...ROUTES, "GET /api/filings?state=held&triage=1": { at: NOW, state: "held", groups: [gathered] } });
  assert.match(text.split("\n", 1)[0], / · held filings: 0 · gathered: 1$/);
  assert.doesNotMatch(await textOf(ROUTES), /gathered:/);
});

testEach("since is 20 minutes, a number of minutes, or an ISO time", [
  { name: "not given", args: {}, at: SINCE },
  { name: "a number", args: { since: 45 }, at: NOW - 45 * MINUTE },
  { name: "a number as text", args: { since: "45" }, at: NOW - 45 * MINUTE },
  { name: "an ISO time", args: { since: "2026-12-04T17:00:00Z" }, at: NOW - 60 * MINUTE },
], async ({ args: arguments_, at }) => {
  const board = fakeBoard(ROUTES);
  await toolOf(board).call(arguments_);
  assert.ok(board.calls.some(({ path }) => path === `/api/run-changes?since=${at}${"since" in arguments_ ? "&asked=1" : ""}`), JSON.stringify(board.calls));
});

testEach("a since that is no time is refused and nothing is read", [
  { name: "words", since: "lately" }, { name: "zero", since: 0 }, { name: "negative", since: -5 }, { name: "a flag", since: true },
], async ({ since }) => {
  const board = fakeBoard(ROUTES);
  const { isError, text } = await toolOf(board).call({ since });
  assert.equal(isError, true);
  assert.match(text, /since must be/);
  assert.deepEqual(board.calls, []);
});

testEach("a source that fails costs only its part, which says so", [
  { name: "the queue", path: "GET /api/queue", says: /Lanes: not read \(no route GET \/api\/queue\)/, keeps: /Host: load/ },
  { name: "the changes", path: `GET /api/run-changes?since=${SINCE}`, says: /Changes: not read \(/, keeps: /Under way \(1\)/ },
  { name: "the host", path: "GET /api/host", says: /Host: unknown \(\/api\/host: /, keeps: /needs you: 1/ },
  { name: "the errors", path: `GET /api/monitoring/errors?since=${SINCE}`, says: /Errors: not read \(/, keeps: /needs you: 1/ },
  { name: "the held pull requests", path: "GET /api/pulls/held", says: /^Held pull requests: not read \(no route GET \/api\/pulls\/held\)$/m, keeps: /needs you: 1/ },
  { name: "the checks run here", path: "GET /api/checks-here", says: /Checks run here: not read \(no route GET \/api\/checks-here\)/, keeps: /needs you: 1/ },
  { name: "the health", path: "GET /api/health", says: /board health unread/, keeps: /Since 17:40Z/ },
], async ({ path, says, keeps }) => {
  const text = await textOf({ ...ROUTES, [path]: undefined });
  assert.match(text, says);
  assert.match(text, keeps);
});

/**
 * Runs `work` with every timer of {@link PART_MS} due at once, and answers how many were set: the other sources answer without a timer, so they still beat it.
 * @param work what runs while the timers are due at once
 */
async function withPartTimeDue<T>(work: Work<T>): Promise<TimedWork<T>> {
  const real = globalThis.setTimeout;
  let timers = 0;
  globalThis.setTimeout = ((done: TimerDone, ms: number) => real(done, ms === PART_MS && ++timers ? 0 : ms)) as typeof setTimeout;
  const result = await thenRestore(work, real);
  return { result, timers };
}

/**
 * Runs `work`, and puts the global `setTimeout` back to `real` however it ends.
 * @param work what runs
 * @param real the timer to put back
 */
async function thenRestore<T>(work: Work<T>, real: typeof setTimeout): Promise<T> {
  try {
    return await work();
  } finally {
    globalThis.setTimeout = real;
  }
}

test("a source that does not answer in time says so and the rest answers", async () => {
  const inner = fakeBoard(ROUTES);
  const board: BoardClient = { ...inner, read: (path) => (path === "/api/host" ? new Promise(() => {}) : inner.read(path)) };
  const { result: { text }, timers } = await withPartTimeDue(() => toolOf(board).call({}));
  assert.ok(timers > 0, "each source is waited for PART_MS and no other time");
  assert.match(text, new RegExp(String.raw`Host: unknown \(/api/host: no answer within ${PART_MS / 1000} s`));
  assert.match(text, /needs you: 1/);
});

test("HEY-440: what is new in the retro or doubled is one line, and nothing is said when there is none", async () => {
  const text = await textOf({ ...ROUTES, "GET /api/retro/news": { items: ["untested 3 (was 0)", "manual 4 (was 2)"] } });
  assert.ok(text.split("\n").includes("New in the retro: untested 3 (was 0); manual 4 (was 2)"), text);
  assert.doesNotMatch(await textOf({ ...ROUTES, "GET /api/retro/news": { items: [] } }), /retro/);
  assert.doesNotMatch(await textOf(ROUTES), /retro/);
});

test("detail: true answers the whole record as JSON", async () => {
  const record = JSON.parse(await textOf(ROUTES, { detail: true })) as CheckInRecordJson;
  assert.equal(record.changes.length, 4);
  assert.equal(record.errors.length, 7);
  assert.equal(record.running.length, 1);
  assert.equal(record.queued.length, 1);
  assert.ok(record.items.length > 0);
});

test("the tool is read only, takes no confirm and says it is the first call of a check-in", () => {
  const tool = toolOf(fakeBoard(ROUTES));
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.deepEqual(Object.keys(tool.inputSchema.properties as object), ["since", "detail"]);
  assert.match(tool.description, /first call of a check-in/);
});

test("HEY-393: the check-in names each pull request held for paperwork with how much is missing and since when", async () => {
  const held = (paperworkHolds: unknown) => textOf({ ...ROUTES, [`GET /api/run-changes?since=${SINCE}`]: { ...CHANGES, sendBacks: { code: 0, paperwork: 0, unnamed: 0, held: 1 }, paperworkHolds } });
  const since = NOW - 45 * MINUTE;
  const text = await held([{ url: PULL, head: "h", misses: ["a", "b", "c"], since }, { url: "https://github.com/a11ign/lab/pull/7", head: "h", misses: ["a"], since: NOW - 2 * MINUTE }]);
  assert.ok(text.includes("Sent back: none. Held back before a review: 1.\nHeld for paperwork now (2), pr names what is missing:\n- a11ign/agent-org #2017: 3 pieces missing, since 17:15Z (45 min ago)\n- a11ign/lab #7: 1 piece missing, since 17:58Z (2 min ago)\n"), text);
  assert.doesNotMatch(await held([]), /Held for paperwork/);
  assert.doesNotMatch(await held(undefined), /Held for paperwork/, "an older board sends no such field");
  assert.match(await held(null), /^Held for paperwork: could not be read$/m);
  const detail = JSON.parse(await textOf({ ...ROUTES, [`GET /api/run-changes?since=${SINCE}`]: { ...CHANGES, paperworkHolds: [{ url: PULL, head: "h", misses: ["a"], since }] } }, { detail: true })) as PaperworkHoldsJson;
  assert.equal(detail.paperworkHolds.length, 1);
});

const counted = (sendBacks: unknown) => textOf({ ...ROUTES, [`GET /api/run-changes?since=${SINCE}`]: { ...CHANGES, sendBacks } });

test("HEY-375: the check-in says how many reviews sent a pull request back for code and for paperwork, and how many heads were held back before one", async () => {
  assert.match(await counted({ code: 3, paperwork: 1, unnamed: 0, held: 4 }), /^Sent back: 3 for code, 1 for paperwork\. Held back before a review: 4\.$/m);
  assert.match(await counted({ code: 2, paperwork: 0, unnamed: 2, held: 0 }), /^Sent back: 2 for code, 0 for paperwork \(2 with no Send-back: line, counted as code\)\.$/m);
  assert.match(await counted({ code: 0, paperwork: 0, unnamed: 0, held: 0 }), /^Sent back: none\.$/m);
  assert.match(await counted(null), /^Sent back: could not be read$/m);
});

const STUCK = "13 jobs need 5 of the 6 cores that live runs and services hold; 8 can start now; this cannot start while the runs now live are live: ask for 8 or fewer, or use --elastic";
const STUCK_ASK = { name: "replay", unit: "agent-org-run-A11_232", jobs: 13, since: NOW - 10 * MINUTE, waitedMs: 10 * MINUTE, reason: "waits for CPU", cannotStart: STUCK };
const withAsks = (waiting: readonly unknown[]): Routes => ({ ...ROUTES, "GET /api/budget": { runs: 1, leases: [], waiting } });

test("HEY-395: an ask that cannot start is listed with its words once it has waited 10 minutes", async () => {
  assert.doesNotMatch(await textOf(withAsks([{ ...STUCK_ASK, waitedMs: 10 * MINUTE - 1 }])), /replay/);
  const text = await textOf(withAsks([STUCK_ASK]));
  assert.ok(text.includes(`Cannot start (2):\n- A11-232 replay: ${STUCK}\n- A11-232: `), text);
  const detail = JSON.parse(await textOf(withAsks([STUCK_ASK]), { detail: true })) as AsksJson;
  assert.deepEqual(detail.asks, [{ key: "A11-232", name: "replay", why: STUCK }]);
});

test("HEY-395: an ask that can still start is not listed, and one outside every run names its holder", async () => {
  assert.doesNotMatch(await textOf(withAsks([{ ...STUCK_ASK, cannotStart: undefined }])), /replay/);
  const text = await textOf(withAsks([{ ...STUCK_ASK, unit: null }]));
  assert.ok(text.includes(`- a person's shell replay: ${STUCK}\n`), text);
});

test("HEY-395: a budget that cannot be read says so and the rest answers", async () => {
  const text = await textOf({ ...ROUTES, "GET /api/budget": undefined });
  assert.match(text, /^Waiting asks: not read \(no route GET \/api\/budget\)$/m);
  assert.match(text, /Cannot start \(1\):\n- A11-232: /);
});

const HOUR = 60 * MINUTE;
const busyRun = (key: string, extra: Record<string, unknown> = {}) => ({ ticket: { key, title: key }, phase: "running", ...extra });
const nextRun = { ticket: { key: "A11-2", title: "A11-2" }, phase: "queued", queuedAt: NOW, startPlace: { place: 1, why: "next" } };

/** The check-in's lines on a board of one slot holding `run`, quiet for `quiet` ms, with `rest` also on it and `free` slots free. */
async function slotLines(run: Record<string, unknown>, { quiet = 3 * HOUR, rest = [nextRun] as unknown[], free = 0 } = {}) {
  const text = await textOf({ ...ROUTES, "GET /api/queue": queueOf([run, ...rest] as never, { max: 1 }), "GET /api/health": healthOf({ freeSlots: free }),
    [`GET /api/run-changes?since=${SINCE}`]: { ...CHANGES, latest: { "A11-1": { at: NOW - quiet, what: "note" } } } });
  return text.split("\n").filter((line) => line.startsWith("Holds a slot"));
}

test("HEY-447: the check-in names a run that has held a slot for over 2 hours doing nothing while another waits for one", async () => {
  assert.deepEqual(await slotLines(busyRun("A11-1")), ["Holds a slot and does nothing: A11-1, 3 h; A11-2 waits for one"]);
});

testEach("HEY-447: the check-in names no run when the slot is not the cause", [
  { name: "a slot is free", run: busyRun("A11-1"), options: { free: 1 } },
  { name: "nothing waits for one", run: busyRun("A11-1"), options: { rest: [] } },
  { name: "the run was active within 2 hours", run: busyRun("A11-1"), options: { quiet: 2 * HOUR } },
  { name: "the run holds no slot", run: busyRun("A11-1", { working: { reason: "waits", at: NOW, slotFreedAt: NOW } }), options: {} },
  { name: "the run's last activity is unread", run: busyRun("A11-9"), options: {} },
], async ({ run, options }) => {
  assert.deepEqual(await slotLines(run, options), []);
});

test("HEY-447: the check-in names a batch that holds a slot once", async () => {
  const rest = [busyRun("A11-3", { batch: "b" }), nextRun];
  const text = await textOf({ ...ROUTES, "GET /api/queue": queueOf([busyRun("A11-1", { batch: "b" }), ...rest] as never, { max: 1 }), "GET /api/health": healthOf({ freeSlots: 0 }),
    [`GET /api/run-changes?since=${SINCE}`]: { ...CHANGES, latest: { "A11-1": { at: NOW - 3 * HOUR, what: "note" }, "A11-3": { at: NOW - 3 * HOUR, what: "note" } } } });
  assert.equal(text.split("\n").filter((line) => line.startsWith("Holds a slot")).length, 1, text);
});

const ROUND_PULL = "https://github.com/hey-proxie/atomaut/pull/2922";
const queuedFor = (key: string, waited: number, extra: Record<string, unknown> = {}) => ({ ticket: { key, title: key, priority: 3 }, phase: "queued", queuedAt: NOW - waited, ...extra });
const roundFor = (key: string, waited: number, extra: Record<string, unknown> = {}) => queuedFor(key, waited, { review: [{ repo: "atomaut", url: ROUND_PULL }], ...extra });
const UNFIT = { wait: "waits for memory: needs about 5.9 GB", brief: "needs 5.9 GB" };

/** The routes of a board holding `entries`, whose health says `runs` of its runs. */
const roundsBoard = (entries: readonly unknown[], runs: Record<string, unknown> = {}): Routes => ({ ...ROUTES, "GET /api/queue": queueOf(entries as never), "GET /api/health": healthOf(runs) });
const roundsText = (entries: readonly unknown[], runs: Record<string, unknown> = {}) => textOf(roundsBoard(entries, runs));

test("HEY-450: a round that has waited over 5 minutes is named with its pull request and reason, the longest wait first, and listed once", async () => {
  const text = await roundsText([roundFor("HEY-1", 9 * MINUTE, { fitWait: UNFIT }), roundFor("HEY-2", 12 * MINUTE, { sessionWait: "a session holds it" })]);
  assert.ok(text.includes("Rounds on an open pull request that have waited over 5 min (2):\n- HEY-2 (hey-proxie/atomaut #2922), 12 min: a session holds it\n- HEY-1 (hey-proxie/atomaut #2922), 9 min: waits for memory: needs about 5.9 GB"), text);
  assert.doesNotMatch(text, /Cannot start/);
});

testEach("HEY-450: what is not a round that has waited long", [
  { name: "a round at 5 minutes", entry: roundFor("HEY-1", 5 * MINUTE, { fitWait: UNFIT }) },
  { name: "a new ticket", entry: queuedFor("HEY-1", 9 * MINUTE, { fitWait: UNFIT }) },
  { name: "a talk session", entry: roundFor("HEY-1", 9 * MINUTE, { talk: true, fitWait: UNFIT }) },
], async ({ entry }) => {
  assert.doesNotMatch(await roundsText([entry]), /Rounds on an open pull request/);
});

test("HEY-450: a round just over 5 minutes is named, and one that waits for a slot says so", async () => {
  assert.match(await roundsText([roundFor("HEY-1", 5 * MINUTE + 1)], { freeSlots: 0 }), /- HEY-1 \(hey-proxie\/atomaut #2922\), 5 min: waits for a free slot$/m);
});

test("HEY-450: under a board-wide hold a round says the hold, and with the health unread the queue's reason", async () => {
  const holding = await roundsText([roundFor("HEY-1", 9 * MINUTE)], { holding: "the Claude allowance is spent" });
  assert.match(holding, /9 min: the Claude allowance is spent$/m);
  assert.doesNotMatch(holding, /Cannot start/);
  const unhealthy: Routes = { ...roundsBoard([roundFor("HEY-1", 9 * MINUTE, { fitWait: UNFIT })]), "GET /api/health": undefined };
  assert.match(await textOf(unhealthy), /9 min: waits for memory/);
});

test("HEY-450: detail: true answers the waiting rounds", async () => {
  const board = roundsBoard([roundFor("HEY-1", 9 * MINUTE, { fitWait: UNFIT })]);
  const record = JSON.parse(await textOf(board, { detail: true })) as WaitingRoundsJson;
  assert.deepEqual(record.waitingRounds, [{ key: "HEY-1", pulls: ["hey-proxie/atomaut #2922"], waitedMs: 9 * MINUTE, why: UNFIT.wait }]);
  assert.deepEqual(record.queued, []);
});

const withSaves = (forcedSaves: unknown) => ({ ...ROUTES, "GET /api/host": { ...HOST, pressure: { ...HOST.pressure, forcedSaves } } });
const run = (name: string | null, threads: number) => ({ run: name, threads });
const program = (name: string, ...runs: ReturnType<typeof run>[]) => ({ program: name, threads: runs.reduce((sum, { threads }) => sum + threads, 0), runs });
const CHROME = program("chrome-headless", run("A11-1052", 41), run("A11-1042", 16));

testEach("HEY-487: one line under Pressure names the programs that force the saves", [
  { name: "one program", saves: { waiting: 58, programs: [CHROME] }, line: "Disk: 57 of 58 threads waiting for a forced save were chrome-headless (A11-1052 41, A11-1042 16)" },
  { name: "a program outside every run, and one partly in a run", saves: { waiting: 9, programs: [program("postgres", run(null, 5)), program("node", run("HEY-1", 3), run(null, 1))] }, line: "Disk: 5 of 9 threads waiting for a forced save were postgres; 4 were node (HEY-1 3, no run 1)" },
  { name: "many programs, each named", saves: { waiting: 10, programs: ["a", "b", "c", "d", "e"].map((name, index) => program(name, run(null, 4 - Math.min(index, 3)))) }, line: "Disk: 4 of 10 threads waiting for a forced save were a; 3 were b; 2 were c; 1 was d; 1 was e" },
  { name: "a single thread", saves: { waiting: 1, programs: [program("postgres", run(null, 1))] }, line: "Disk: 1 of 1 thread waiting for a forced save was postgres" },
  { name: "none seen", saves: { waiting: 0, programs: [] }, line: "Disk: no thread seen waiting for a forced save" },
  { name: "unreadable", saves: { unreadable: "EACCES" }, line: "Disk: what waits for a forced save cannot be read (/proc wchan: EACCES)" },
], async ({ saves, line }) => {
  const text = await textOf(withSaves(saves));
  const lines = text.split("\n");
  assert.equal(lines[lines.findIndex((each) => each.startsWith("Pressure:")) + 1], line);
});

test("HEY-487: a calm disk, and a board with no pressure, have no Disk line", async () => {
  assert.doesNotMatch(await textOf(ROUTES), /^Disk:/m);
  const text = await textOf({ ...ROUTES, "GET /api/host": { ...HOST, pressure: undefined } });
  assert.match(text, /^Pressure: not read/m);
  assert.doesNotMatch(text, /^Disk:/m);
});

test("HEY-487: a long reason that wchan cannot be read is cut at 80 characters", async () => {
  const text = await textOf(withSaves({ unreadable: "x".repeat(200) }));
  const line = present(text.split("\n").find((each) => each.startsWith("Disk:")), "the Disk line of the check-in text");
  assert.equal(line, `Disk: what waits for a forced save cannot be read (/proc wchan: ${oneLine("x".repeat(200), 80)})`);
});

const healthHolding = (loopHolds: object) => ({ ...healthOf({}), figures: { ...healthOf({}).figures, loopHolds } });

test("HEY-490: the host part says how often the board thread was held and the longest, with its call and nearest frame", async () => {
  const said = async (loopHolds: object) => textOf({ ...ROUTES, "GET /api/health": healthHolding(loopHolds) });
  assert.match(await said({ lastHour: 4, longestMs: 4251, longestIn: "lstatSync at src/a.ts:105 < src/b.ts:142" }),
    /\nHost: .*(\n.*)*\nBoard thread: held over 1 s 4 times in the last hour, the longest 4\.3 s in lstatSync at src\/a\.ts:105\n/);
  assert.match(await said({ lastHour: 1, longestMs: 1200, longestIn: "no JavaScript frame" }), /\nBoard thread: held over 1 s 1 time in the last hour, the longest 1\.2 s in no JavaScript frame\n/);
  assert.match(await said({ lastHour: 0, longestMs: 0, longestIn: null }), /\nBoard thread: no hold over 1 s in the last hour\n/);
  assert.doesNotMatch(await textOf(ROUTES), /Board thread/);
});

test("HEY-490: the board thread's holds are said although the host could not be read", async () => {
  const text = await textOf({ ...ROUTES, "GET /api/health": healthHolding({ lastHour: 0, longestMs: 0, longestIn: null }), "GET /api/host": undefined as never });
  assert.match(text, /Host: unknown .*\nBoard thread: no hold over 1 s/);
});

testEach("HEY-511: a store's restart is counted in health, and has a line of its own when the board found it inside the window", [
  { name: "inside the window", since: SINCE, lines: 1 },
  { name: "before it", since: SINCE - 1, lines: 0 },
], async ({ since, lines }) => {
  const reason = "atomaut-monitoring-victoriametrics-1 restarted 3 times in the last 24 hours";
  const signals = [{ kind: "store-restarted", key: null, reason, since, act: "compare", target: "atomaut-monitoring-victoriametrics-1" }];
  const other = { kind: "stalled", key: null, reason: "another item inside the window", since: NOW, act: "look", target: "x" };
  const text = await textOf({ ...ROUTES, "GET /api/board-signals": { at: NOW, signals: [...signals, other] } });
  assert.doesNotMatch(text, /Store: another item/);
  assert.match(text, /health: 1 ·/);
  assert.equal(text.split("\n").filter((line) => line === `Store: ${reason}`).length, lines, text);
});

test("HEY-692: a low or unread GitHub allowance has a line of its own, and with none there is no line", async () => {
  const signal = (kind: string, reason: string) => ({ kind, key: null, reason, since: NOW, act: "look", target: reason });
  const signals = [signal("github-allowance-low", "GitHub allowance low: atomaut-workers GraphQL, 12% left (600 of 5000), resets 18:15Z"), signal("github-allowance-unread", "GitHub allowance not read: atomaut-workers REST")];
  const text = await textOf({ ...ROUTES, "GET /api/board-signals": { at: NOW, signals } });
  for (const { reason } of signals) assert.equal(text.split("\n").filter((line) => line === reason).length, 1, text);
  assert.doesNotMatch(await textOf(ROUTES), /GitHub allowance/);
});

test("HEY-523: the line under Cannot start says that the ticket gives way, and to what", async () => {
  const line = "gives way to HEY-12, which is queued";
  const text = await textOf({ ...ROUTES, "GET /api/queue": queueOf([queuedFor("HEY-30", MINUTE, { fitWait: { wait: line, brief: line, givesWay: true } })] as never) });
  assert.match(text, /Cannot start \(1\):\n- HEY-30: gives way to HEY-12, which is queued/);
});

test("HEY-675: detail: true carries what triage left for the owner and closed, and the words say its last run under the held findings", async () => {
  const run = { at: NOW - MINUTE, state: "done", hasCounts: true, isActed: true, filed: 4, closed: 9, tickets: ["A11-1"], failures: [] };
  const triage = { state: "on", last: run, good: run, forOwner: [{ id: "a", title: "slow login", settles: "one trace" }], closed: [{ id: "b", title: "retry loop", proof: "acme/app#7" }], wouldClose: [] };
  const counts = { findings: 1, serious: 0, seriousSince: null };
  const routes = { ...ROUTES, "GET /api/filings?state=held&triage=1": { at: NOW, state: "held", groups: [], counts, triage } };
  assert.match(await textOf(routes), /^Held findings: 1, none of them a silent failure or a defect\nTriage: last ran 1 min ago: filed 4, closed 9, left 1 for you$/m);
  assert.deepEqual((JSON.parse(await textOf(routes, { detail: true })) as TriageJson).triage, triage);
});

test("HEY-674: detail: true carries the held findings' counts", async () => {
  const counts = { findings: 3, serious: 1, seriousSince: NOW - MINUTE };
  const routes = { ...ROUTES, "GET /api/filings?state=held&triage=1": { at: NOW, state: "held", groups: [], counts } };
  const record = JSON.parse(await textOf(routes, { detail: true })) as HeldFindingsJson;
  assert.deepEqual(record.heldFindings, counts);
  assert.match(await textOf(routes), /^Held findings: 3, of them 1 silent failure or defect, the oldest 1 min old$/m);
});

const heldFor = (number: number, minutes: number) => ({ url: `https://github.com/a11ign/lab/pull/${number}`, key: `A11-${number}`, since: NOW - minutes * MINUTE, waits: "waits for its checks at 564cac6" });

test("HEY-679: a pull request held over 30 minutes stands at the top, before the lanes, and one held for less in its own list", async () => {
  const text = await textOf({ ...ROUTES, "GET /api/pulls/held": { pulls: [heldFor(1, 29), heldFor(2, 31)] } });
  assert.ok(text.startsWith("Held by the board for over 30 min (1):\n- lab#2 (A11-2), 31 min: waits for its checks at 564cac6\nneeds you: "), text);
  assert.ok(text.includes("\nHeld by the board (1):\n- lab#1 (A11-1), 29 min: waits for its checks at 564cac6\n"), text);
  assert.ok(text.indexOf("Under way (1):") < text.indexOf("Held by the board (1):"), text);
  assert.doesNotMatch(await textOf(ROUTES), /Held by the board|Held pull requests/);
});

test("HEY-679: detail: true names the held pull requests, the longest first, and says when they were not read", async () => {
  const record = JSON.parse(await textOf({ ...ROUTES, "GET /api/pulls/held": { pulls: [heldFor(1, 29), heldFor(2, 31)] } }, { detail: true })) as HeldPullsJson;
  assert.deepEqual(record.heldPulls?.map(({ key, heldMs }) => [key, heldMs]), [["A11-2", 31 * MINUTE], ["A11-1", 29 * MINUTE]]);
  const unread = JSON.parse(await textOf({ ...ROUTES, "GET /api/pulls/held": undefined }, { detail: true })) as HeldPullsJson;
  assert.equal(unread.heldPulls, null);
});

test("HEY-679: a detail: true answer too large for its cap drops held pull requests and says how to read them", async () => {
  const pulls = Array.from({ length: 900 }, (_, at) => ({ ...heldFor(at, 40), waits: "z".repeat(300) }));
  const { heldPulls, omitted } = JSON.parse(await textOf({ ...ROUTES, "GET /api/pulls/held": { pulls } }, { detail: true })) as TrimmedHeldPullsJson;
  assert.equal(omitted.heldPulls.get, "check_in without detail");
  assert.equal(heldPulls.length + omitted.heldPulls.dropped, 900);
  assert.equal(heldPulls[0].key, "A11-0", "the shortest held are the ones dropped");
});
