import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { DrainRecord } from "../../install/update/update-drain.types.ts";
import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { herdrName } from "../pool/pool.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { memoryDrain, poolFixture } from "../pool/pool-fixture.ts";
import { publishDirectory } from "../pool/pool-paths.ts";
import { finishCrashed, retryClosedRun } from "../pool-resume/pool-crash-retry.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import type { PublishRun, Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { find, replace } from "../queue/queue-entries-and-outcomes.ts";
import { loseInRestart, LOST_IN_RESTART } from "../queue/queue-readopt.ts";
import { finish, markStarting } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import { emptyQueue, queueWriter, writerOf, writerToStart } from "../queue-store/queue.ts";
import { CREATED_FILE } from "../run-filing/writer/created-tickets.ts";
import { writerDirectory } from "../ticket-source/ticket-paths.ts";
import { PUBLISHED_FILE } from "../worker-files/worker-files.ts";
import { crashRetryAfter } from "./crash-retry.ts";
import { isPublishRetryable, isWriterRetryable, retryPublish, retryWriter } from "./failed-retry.ts";
import type { FailureThrower, StderrRun } from "./failed-retry.types.ts";

const KEY = "NBF-1";
const HOUR = 3_600_000;
const FIRST_WAIT = 30_000;
const START = Date.now() + HOUR;
const staleSocket = () => new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
const WRITER = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } };
const REQUEST = { id: "w1", request: "Show the requests a person made", mode: "quick" as const, placement: "manual" as const, form: {} };

/** A queue with `KEY` starting, at 0. */
const starting = (): Queue => markStarting(queuedOne(), KEY, { now: 0 });
const queuedOne = (): Queue => ({ ...emptyQueue(2), entries: [{ ticket: { key: KEY }, repos: ["a"], model: "sonnet", effort: "high", phase: "queued", queuedAt: 0 } as unknown as Queue["entries"][number]] });

/** NBF-1 queued over a tracker whose read of the ticket throws what `failure` makes while `failing.on`: the run's start reads the ticket first, so it crashes. `tick(after)` moves the clock and runs a pass. */
function crashing(failure: FailureThrower) {
  const tracker = createFakeTracker([fakeTicket(KEY)]);
  const failing = { on: true };
  const reads = { count: 0 };
  const source: TicketSource = { ...tracker, read: async (key) => {
    if (failing.on) {
      reads.count += 1;
      throw failure();
    }
    return tracker.read(key);
  } };
  const clock = { now: START };
  const made = poolFixture({ keys: [KEY], max: 1, source, now: () => clock.now, tickets: { workingState: "In Progress" } });
  const tick = async (after = 0) => { clock.now += after; await made.pool.tick(); };
  return { ...made, failing, reads, tick, log: () => logOf(made.store.get(), KEY) };
}


test("A11-494: a run that crashes while starting, on an error that is not transient, is started again once by itself; the second crash stays Failed", async () => {
  const run = crashing(() => new Error("the plan could not be read"));
  await run.tick();
  assert.deepEqual([run.entry(KEY).outcome, run.entry(KEY).crashRetry], [{ kind: "crashed", reason: "the plan could not be read" }, { count: 0, retryAt: START + FIRST_WAIT, fallback: true }]);
  await run.tick(FIRST_WAIT);
  assert.equal(run.reads.count, 2, "started again once, by itself");
  assert.deepEqual(run.log().filter((event) => event.kind === "requeued").map((event) => event.kind === "requeued" && event.why), ["fallback"], "logged as a fallback, not as a network retry");
  assert.ok(run.log().some((event) => event.kind === "finished" && event.outcome === "crashed" && event.reason === "the plan could not be read"), "the cause stays in the run's log");
  assert.deepEqual([run.entry(KEY).outcome?.kind, run.entry(KEY).fallbacks, run.entry(KEY).crashRetry], ["crashed", ["failed-retry"], { count: 0 }], "the second crash schedules nothing");
  await run.tick(HOUR);
  assert.equal(run.reads.count, 2, "no second automatic retry");
});

test("A11-494: the one retry spends none of the transient retries, and a transient crash after it gets its usual wait", () => {
  const crashedAt = (error: unknown, fallbacks?: readonly "failed-retry"[], count = 0) => {
    const queue = replace(starting(), KEY, (entry) => ({ ...entry, crashRetry: { count }, ...(fallbacks !== undefined && { fallbacks }) }));
    return find(finishCrashed(queue, KEY, { err: error, now: 1000 }), KEY)?.crashRetry;
  };
  assert.deepEqual(crashedAt(new Error("bad plan")), { count: 0, retryAt: 1000 + FIRST_WAIT, fallback: true });
  assert.deepEqual(crashedAt(new Error("bad plan"), undefined, 1), { count: 1, retryAt: 1000 + FIRST_WAIT, fallback: true }, "the count is kept");
  assert.deepEqual(crashedAt(new Error("bad plan"), ["failed-retry"], 1), { count: 1 }, "with the retry used: nothing scheduled, as before");
  assert.deepEqual(crashedAt(staleSocket(), ["failed-retry"]), { count: 1, retryAt: 1000 + FIRST_WAIT }, "a transient crash after it: the first of its two retries");
  assert.deepEqual(crashedAt(staleSocket()), { count: 1, retryAt: 1000 + FIRST_WAIT }, "a transient crash never spends the one retry");
  assert.deepEqual(crashRetryAfter(new Error("bad plan"), { count: 1 }, 1000), { count: 1 }, "crashRetryAfter alone is unchanged");
});

test("A11-494: a batch's start crash gives each of its tickets the one retry, and a ticket that used it gets none", () => {
  const both: Queue = { ...starting(), entries: [present(find(starting(), KEY), "the starting entry of the test ticket"), { ...present(find(starting(), KEY), "the starting entry of the test ticket"), ticket: { key: "NBF-2" } as never, fallbacks: ["failed-retry"] }] };
  let ended = both;
  for (const key of [KEY, "NBF-2"]) ended = finishCrashed(ended, key, { err: new Error("bad plan"), now: 5 });
  assert.deepEqual(find(ended, KEY)?.crashRetry, { count: 0, retryAt: 5 + FIRST_WAIT, fallback: true });
  assert.equal(find(ended, "NBF-2")?.crashRetry, undefined);
});


test("A11-494: a reseat whose Claude could not start again, on an error that is not transient, schedules the one retry; with it used, nothing", () => {
  assert.deepEqual(reseatFailed(undefined), { count: 0, retryAt: 7 + FIRST_WAIT, fallback: true });
  assert.equal(reseatFailed(["failed-retry"]), undefined);
});

/** The retries of NBF-1, crashed and then given what a reseat whose Claude would not start again gives it (`retryClosedRun`) at 7, having taken `fallbacks`. */
function reseatFailed(fallbacks: readonly "failed-retry"[] | undefined): Queue["entries"][number]["crashRetry"] {
  const ended = finish(starting(), KEY, { outcome: { kind: "crashed", reason: "no claude" }, now: 5 });
  let queue = fallbacks === undefined ? ended : replace(ended, KEY, (entry) => ({ ...entry, fallbacks }));
  const context = { now: () => 7, store: { get: () => queue, set: (next: Queue) => { queue = next; } } } as unknown as PoolContext;
  retryClosedRun(context, [KEY], new Error("claude: command not found"));
  return find(queue, KEY)?.crashRetry;
}


test("A11-494: a run lost in a restart a second time is queued again once at the front, as a fallback; a third loss ends it", () => {
  const running = (queue: Queue): Queue => replace(queue, KEY, (entry) => ({ ...entry, phase: "running" }));
  const other: Queue["entries"][number] = { ...present(find(queuedOne(), KEY), "the queued entry of the test ticket"), ticket: { key: "NBF-9" } as never };
  const once = loseInRestart(running({ ...queuedOne(), entries: [other, ...queuedOne().entries] }), KEY, 10);
  assert.deepEqual([find(once, KEY)?.phase, find(once, KEY)?.lostInRestart], ["queued", { at: 10 }]);
  const twice = loseInRestart(running(once), KEY, 20);
  assert.deepEqual([twice.entries[0]?.ticket.key, find(twice, KEY)?.phase, find(twice, KEY)?.lostInRestart, find(twice, KEY)?.fallbacks], [KEY, "queued", { at: 20 }, ["failed-retry"]], "at the front, its worktree's earlier work still named");
  assert.deepEqual(logOf(twice, KEY).filter((event) => event.kind === "requeued").map((event) => event.kind === "requeued" && event.why), ["retry", "fallback"]);
  const thrice = loseInRestart(running(twice), KEY, 30);
  assert.deepEqual([find(thrice, KEY)?.phase, find(thrice, KEY)?.outcome], ["finished", LOST_IN_RESTART]);
});

test("A11-494: a first loss in a restart keeps the fallbacks the ticket has taken, so a restart never gives one back", () => {
  const taken = replace(queuedOne(), KEY, (entry) => ({ ...entry, phase: "running", fallbacks: ["no-outcome"] }));
  assert.deepEqual(find(loseInRestart(taken, KEY, 10), KEY)?.fallbacks, ["no-outcome"]);
});


const settle = (): Promise<void> => poolWorkSettled();

test("A11-494: a quick writer run past its time with no tickets is queued again once, as its own run that names what it retries", async () => {
  const made = await working({});
  made.clock.now += 30 * 60_000 + 1;
  await made.pool.tick();
  assert.deepEqual([made.run()?.phase, made.run()?.failure], ["finished", "it did not finish within 30 minutes"], "the failed run keeps its record and its cause");
  assert.deepEqual(made.run("w1-retry")?.retryOf, { id: "w1", failure: "it did not finish within 30 minutes" });
  assert.deepEqual([made.run("w1-retry")?.request, made.run("w1-retry")?.mode], [REQUEST.request, "quick"]);
});

test("A11-494: a quick writer run that ends needs-human with no tickets is queued again once; its retry, failing the same way, is not", async () => {
  const made = await working({});
  writeFileSync(join(made.dir, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "Which goal does it serve?", created: [] }));
  made.status.set(made.name, "idle");
  await made.pool.tick();
  await settle();
  assert.equal(made.run()?.failure, "Which goal does it serve?");
  assert.deepEqual(made.run("w1-retry")?.retryOf, { id: "w1", failure: "Which goal does it serve?" });
  await made.pool.tick();
  const retryName = herdrName("writer-w1-retry");
  made.status.set(retryName, "working");
  await made.pool.tick();
  writeFileSync(join(writerDirectory(made.settings, "w1-retry"), "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "Still unclear", created: [] }));
  made.status.set(retryName, "idle");
  await made.pool.tick();
  await settle();
  assert.deepEqual([made.run("w1-retry")?.phase, made.run("w1-retry")?.failure], ["finished", "Still unclear"]);
  assert.deepEqual(made.writers().map(({ id }) => id), ["w1", "w1-retry"], "no second retry");
});

test("A11-494: a writer run that filed a ticket, or whose record of what it filed cannot be read, is not retried: a second run would file again", async () => {
  const filed = await working({});
  writeFileSync(join(filed.dir, CREATED_FILE), `${JSON.stringify({ identifier: "NBF-3" })}\n`);
  filed.clock.now += 30 * 60_000 + 1;
  await filed.pool.tick();
  assert.deepEqual([filed.run()?.failure, filed.writers().length], ["it did not finish within 30 minutes", 1]);
  const unread = await working({});
  mkdirSync(join(unread.dir, CREATED_FILE));
  unread.clock.now += 30 * 60_000 + 1;
  await unread.pool.tick();
  assert.match(unread.run()?.failure ?? "", /cannot be read/);
  assert.equal(unread.writers().length, 1, "an unreadable record");
});

test("A11-494: a grill run's needs-human is still its question, and no grill run is retried", async () => {
  const made = await working({ mode: "grill" });
  writeFileSync(join(made.dir, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "Which goal does it serve?" }));
  made.status.set(made.name, "idle");
  await made.pool.tick();
  await settle();
  assert.deepEqual([made.run()?.phase, made.run()?.waiting?.question, made.writers().length], ["running", "Which goal does it serve?", 1]);
  const failedGrill: WriterRun = { ...present(made.run(), "the current writer run of the fixture"), phase: "finished", failure: "x" };
  assert.equal(isWriterRetryable(failedGrill), false);
  assert.equal(isWriterRetryable({ ...failedGrill, mode: "verify" }), false, "nor a check run");
  assert.equal(isWriterRetryable({ ...failedGrill, mode: "quick", failure: "stopped on the board" }), false, "nor a run a person stopped");
  assert.equal(isWriterRetryable({ ...failedGrill, mode: "quick", team: "A11" }), false, "nor a dependency sweep's run, which asks again itself");
  assert.equal(isWriterRetryable({ ...failedGrill, mode: "quick" }), true, "POSITIVE CONTROL: a quick run");
});

test("A11-494: a failed writer run is not retried past the cap on unfinished requests, and the failed run stays as it was", () => {
  const failed: WriterRun = { ...REQUEST, phase: "finished", queuedAt: 0, tickets: [], failure: "it stopped without writing an outcome" };
  const open = (id: string): WriterRun => ({ ...REQUEST, id, phase: "queued", queuedAt: 0, tickets: [] });
  const full: Queue = { ...emptyQueue(3), writers: [failed, open("a"), open("b"), open("c")] };
  const capped = retryWriter(full, "w1", 5);
  assert.equal(capped.queue, full);
  assert.match(capped.refused ?? "", /3 new-ticket requests are unfinished already/);
  const room: Queue = { ...emptyQueue(3), writers: [failed, open("a")] };
  const retried = retryWriter(room, "w1", 5).queue;
  assert.deepEqual(writerOf(retried, "w1-retry")?.retryOf, { id: "w1", failure: failed.failure });
  assert.equal(retryWriter(retried, "w1", 6).queue, retried, "a second call queues no second run under the same id");
});

test("A11-494: a writer run whose start fails is queued again once; the retry failing the same way is not", async () => {
  const made = writing({}, {});
  await made.pool.tick();
  assert.equal(made.run()?.failure, "this machine names no tickets.writer");
  assert.deepEqual(made.run("w1-retry")?.retryOf, { id: "w1", failure: "this machine names no tickets.writer" });
  await made.pool.tick();
  await made.pool.tick();
  assert.deepEqual([made.run("w1-retry")?.failure, made.writers().length], ["this machine names no tickets.writer", 2]);
});

test("A11-494: a writer run a person stops while it starts is not retried when the start then fails", async () => {
  const made = writing({}, WRITER);
  let pool = made.pool;
  const herdr = (commandArguments: string[]): string => {
    if (commandArguments.includes("workspace") && commandArguments.includes("create")) {
      pool.stopWriterRun("w1");
      throw new Error("herdr exited 1");
    }
    return made.herdr.run(commandArguments);
  };
  pool = made.restart({ herdr, herdrAsync: async (commandArguments) => herdr(commandArguments) });
  await pool.tick();
  assert.equal(made.run()?.phase, "finished");
  assert.deepEqual(made.writers().map(({ id }) => id), ["w1"], "no retry of a stopped run");
});

test("A11-494: a board retry of a writer run waits while the queue is paused, as the board's own check runs do; a person's request does not", () => {
  const failed: WriterRun = { ...REQUEST, phase: "finished", queuedAt: 0, tickets: [], failure: "x" };
  const paused: Queue = { ...emptyQueue(3), paused: true, writers: [failed] };
  const withRetry = retryWriter(paused, "w1", 5).queue;
  assert.equal(writerToStart(withRetry, 5), undefined);
  assert.equal(writerToStart({ ...withRetry, paused: false }, 5)?.id, "w1-retry");
  assert.equal(writerToStart(queueWriter(paused, { ...REQUEST, id: "w9" }, 5), 5)?.id, "w9");
});

test("A11-494: a writer run lost in a restart is queued again once; one that filed a ticket is not", async () => {
  assert.deepEqual(await lostWriter([]), ["the pool restarted while it was running", true], "it filed nothing");
  assert.deepEqual(await lostWriter(["NBF-3"]), ["the pool restarted while it was running", false], "it filed NBF-3");
});

/** A writer run that filed `filed` and that a restart lost: why it failed, and whether it was queued again. */
async function lostWriter(filed: readonly string[]): Promise<readonly [string | undefined, boolean]> {
  const made = await working({});
  writeFileSync(join(made.dir, CREATED_FILE), filed.map((key) => `${JSON.stringify({ identifier: key })}\n`).join(""));
  made.status.delete(made.name);
  await made.restart({}).reconcile();
  return [made.run()?.failure, made.run("w1-retry") !== undefined];
}

/** The writer run `request`, over `tickets`, started and seen working. */
async function working(request: Partial<WriterRun>) {
  const made = writing(request, WRITER);
  await made.pool.tick();
  made.status.set(made.name, "working");
  await made.pool.tick();
  return made;
}

/** A pool over `tickets` with the quick writer run `request` queued, and its herdr name, folder and record. */
function writing(request: Partial<WriterRun>, tickets: Record<string, unknown>) {
  const clock = { now: 100 };
  const made = poolFixture({ keys: [], tickets, now: () => clock.now });
  const id = request.id ?? REQUEST.id;
  made.store.set(queueWriter(made.store.get(), { ...REQUEST, ...request }, 0));
  const writers = () => made.store.get().writers ?? [];
  return { ...made, clock, id, name: herdrName(`writer-${id}`), dir: writerDirectory(made.settings, id), run: (which = id) => writerOf(made.store.get(), which), writers };
}

const at = (hour: number, minute: number): number => new Date(2026, 9, 21, hour, minute).getTime();
const drainRecord = (): DrainRecord => ({ target: "v0.280.0", since: new Date(at(12, 30)).toISOString(), deadline: new Date(at(14, 30)).toISOString(), stopped: [] });

test("A11-494: a writer run and a publish run stopped for an update are queued again once, and start only once the update has applied", async () => {
  const drain = memoryDrain();
  let clock = at(13, 0);
  const made = poolFixture({ keys: [], drain, now: () => clock, startUpdate: () => {}, tickets: WRITER });
  const queued = queueWriter(queueWriter(made.store.get(), REQUEST, 0), { ...REQUEST, id: "w2" }, 0);
  const writers = present(queued.writers, "the writer runs of the queue").map((run) => (run.id === "w1" ? { ...run, phase: "running" as const, workspace: "w8", pane: "w8:p1" } : { ...run, phase: "starting" as const }));
  made.store.set({ ...queued, writers, publish: { id: "p1", keys: [], prs: [], phase: "running", queuedAt: 1, workspace: "w9", pane: "w9:p1" } });
  drain.current = { kind: "draining", record: drainRecord() };
  clock = at(14, 31);
  await made.pool.tick();
  const { publish } = made.store.get();
  assert.deepEqual([publish?.phase, publish?.retried?.failure], ["queued", "stopped for the update to v0.280.0 at 14:31: publish again"]);
  assert.deepEqual(made.store.get().writers?.map(({ id, phase }) => [id, phase]), [["w1", "finished"], ["w2", "finished"], ["w1-retry", "queued"], ["w2-retry", "queued"]], "the running one and the starting one");
  assert.equal(made.store.get().writers?.[1]?.failure, "stopped for the update to v0.280.0 at 14:31", "the card no longer asks the person to ask again: the board does");
  await made.pool.tick();
  assert.equal(made.store.get().publish?.phase, "queued", "nothing starts while the update drains");
});

test("A11-494: a publish run that failed and was never seen working, with no links file, is started again once", async () => {
  const made = publishingRun();
  made.clock.now += 30 * 60_000 + 1;
  await made.pool.tick();
  assert.deepEqual(made.store.get().publish?.retried, { failure: "it did not finish within 30 minutes", at: made.clock.now });
  assert.equal(made.store.get().publish?.seenWorking, undefined);
});

test("A11-494: a publish run seen working, or that wrote its links file, stays Failed: it may have posted", async () => {
  const seen = publishingRun({ seenWorking: true });
  seen.clock.now += 30 * 60_000 + 1;
  await seen.pool.tick();
  assert.deepEqual([seen.store.get().publish?.phase, seen.store.get().publish?.retried], ["finished", undefined]);
  const wrote = publishingRun();
  mkdirSync(wrote.dir, { recursive: true });
  writeFileSync(join(wrote.dir, PUBLISHED_FILE), "https://chat.example/m/1\n");
  wrote.clock.now += 30 * 60_000 + 1;
  await wrote.pool.tick();
  assert.deepEqual([wrote.store.get().publish?.phase, wrote.store.get().publish?.retried], ["finished", undefined], "its links file is there");
  const linked: PublishRun = { id: "p1", keys: [KEY], prs: [], phase: "finished", queuedAt: 1, failure: "it did not finish within 30 minutes" };
  assert.equal(isPublishRetryable(linked), true);
  assert.equal(isPublishRetryable({ ...linked, retried: { failure: "earlier", at: 0 } }), false, "and never twice");
});

test("A11-494: a publish run caught starting by a restart is started again once; one already retried is not", async () => {
  assert.deepEqual(await lostPublish({}), ["queued", "the pool restarted while it was running"]);
  assert.deepEqual(await lostPublish({ retried: { failure: "earlier", at: 0 } }), ["finished", "earlier"]);
});

/** A publish run caught starting by a restart, with `over` on its record: its phase after the restart, and the failure its retry records. */
async function lostPublish(over: Partial<PublishRun>): Promise<readonly [string | undefined, string | undefined]> {
  const made = publishingRun({ phase: "starting", workspace: undefined, pane: undefined, ...over });
  await made.restart({}).reconcile();
  const { publish } = made.store.get();
  return [publish?.phase, publish?.retried?.failure];
}

/** A pool with a publish run of NBF-1 running, never seen working, with `over` on its record. */
function publishingRun(over: Partial<PublishRun> = {}) {
  const clock = { now: 100 };
  const made = poolFixture({ keys: [], now: () => clock.now });
  const publish: PublishRun = { id: "p1", keys: [KEY], prs: [], phase: "running", queuedAt: 1, startedAt: 50, workspace: "w9", pane: "w9:p1", ...over };
  made.store.set({ ...made.store.get(), publish });
  return { ...made, clock, name: herdrName("publish-p1"), dir: publishDirectory(made.settings, "p1") };
}

test("A11-494: retryPublish keeps the run and its pull requests, and drops what its last start and end recorded", () => {
  const failed: PublishRun = { id: "p1", keys: [KEY], prs: [], phase: "finished", queuedAt: 1, startedAt: 2, finishedAt: 3, lastTerminal: { workspace: "w", pane: "p" }, failure: "gone", checks: ["c1"] };
  assert.deepEqual(retryPublish({ ...emptyQueue(1), publish: failed }, 9).publish, { id: "p1", keys: [KEY], prs: [], phase: "queued", queuedAt: 9, checks: ["c1"], retried: { failure: "gone", at: 9 } });
});

/** What `run` writes to stderr while it runs, one chunk at a time. */
async function stderrOf(run: StderrRun): Promise<string[]> {
  const written: string[] = [];
  await writingTo(written, run);
  return written;
}

/** Runs `run` with the writes to stderr collected into `written`, and puts stderr back after it. */
async function writingTo(written: string[], run: StderrRun): Promise<void> {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
    await run();
  } finally {
    process.stderr.write = write;
  }
}

test("HEY-289: a publish run caught by a restart still says why it failed in the board's log, under its code", async () => {
  const written = await stderrOf(() => lostPublish({}));
  assert.ok(written.includes("ticket:serve: the publish run failed (the pool restarted while it was running) error=publish-run-failed run=p1\n"), written.join(""));
});

test("HEY-555: a retry keeps who asked for the request", () => {
  const queued = queueWriter(emptyQueue(2), { ...REQUEST, model: "sonnet", effort: "medium", agent: "NBF-2" }, 0);
  const failed = { ...queued, writers: queued.writers?.map((run) => ({ ...run, phase: "finished" as const, failure: "it crashed" })) };
  assert.equal(writerOf(retryWriter(failed, "w1", 1).queue, "w1-retry")?.agent, "NBF-2");
});
