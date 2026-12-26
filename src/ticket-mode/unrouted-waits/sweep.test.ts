/** A closed kind's new case is held while the closed ticket's merged pull request is not running in the board's version. */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the unrouted-wait sweep and the dependency sweep's writer path over the fake code host, an in-memory queue, a stub tracker and a temporary state directory
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import { refusingWrite } from "../missing-tickets/refusing-fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { emptyQueue, writerEnded } from "../queue-store/queue.ts";
import type { Entry, Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../settings/settings.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { boardDependencySweep, DEPENDENCY_TICKETS_FILE } from "../dependency-updates/board.ts";
import { loadState } from "../dependency-updates/filed.ts";
import type { PullState } from "../../plugins/contracts/tracker.ts";
import type { FixMerge, FixRunning } from "./running.types.ts";
import { unroutedWaitSweep } from "./sweep.ts";
import type { AsyncAction, CommentRecord } from "./sweep.types.ts";
import { loadWaitsState, unroutedWaitsRoute, waitsPathOf } from "./state.ts";

const MIN = 60_000;
/** The epic the board's settings name (`tickets.dependencyEpic`) in these tests. */
const DEPENDENCY_EPIC = "A11-251";
/** A little more than the thirty minutes a wait may last. */
const FIRES_AFTER_MS = 31 * MIN;
const PULL = "https://github.com/a11ign/agent-org/pull/2086";
/** The pull request that closed the kind's ticket `A11-700`. */
const FIX = "https://github.com/a11ign/agent-org/pull/2145";

/**
 * A finished run whose reviewer's verdict is not on its pull request: the board records no time for it, so the sweep's first sight is its clock.
 * @param key the ticket whose run it is
 * @param why the reason the verdict is missing, which the wait names
 */
const unposted = (key: string, why = "verdict not posted: the reviewer ended without writing a verdict file"): Entry =>
  ({ ticket: { key }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: PULL }] }, verdictNotPosted: why }) as unknown as Entry;

/**
 * A closed kind's next ticket, for the shape of the closed one named `shape`, files only the new case and tells the new ticket nothing of the old one.
 * @param shape the name of the shape the closed ticket has
 * @param pulls the pull requests linked to the closed ticket, with their states
 * @param ready sets the board up before the ticket is filed
 */
async function assertNewTicketNotTold(shape: string, pulls: Record<string, PullState>, ready: (b: ReturnType<typeof board>) => void): Promise<void> {
  const harness = await recurring(pulls, ready);
  nextGenerationNamesOnlyA11_20(harness);
  assert.deepEqual(harness.version.asked, [], `${shape}: the board's version is not asked`);
  assert.equal(harness.tracker.comments.length, 0, `${shape}: a closed ticket is not commented on`);
  harness.finish(1, "A11-701");
  await harness.tick();
  await harness.tick();
  assert.equal(harness.tracker.comments.length, 0, `${shape}: the new ticket is not told of the case the closed one already named`);
}

/**
 * The kind was asked for once more, as its second generation, naming the case `A11-20` the closed ticket was never told of and not `A11-10`, which it was.
 * @param harness the board whose requests are checked
 */
function nextGenerationNamesOnlyA11_20(harness: ReturnType<typeof board>): void {
  assert.equal(harness.requests().length, 2, "a second ticket, for the kind's next occurrence, once");
  assert.equal(harness.record()["unrouted-wait:verdict-not-posted:2"]?.state, "requested");
  const text = harness.requests()[1]!.request;
  assert.ok(text.includes("A11-20's pull request") && !text.includes("A11-10's pull request"), "it names only the case the closed ticket was never told of");
}

function board(toolRepository: string | null = "a11ign/agent-org") {
  const stateDirectory = temporaryDirectory("unrouted-waits-");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  const queuePath = join(stateDirectory, "tickets", "queue.json");
  let queue: Queue = { ...emptyQueue(2), paused: false, entries: [] };
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const clock = { at: 1_700_000_000_000 };
  const tracker = { over: new Set<string>(), comments: [] as CommentRecord[], unreadable: false, pulls: {} as Record<string, Record<string, PullState>>, pullsUnreadable: false };
  const version = { contains: new Set<string>(), unknown: null as string | null, asked: [] as string[], merges: [] as FixMerge[] };
  const fixRunning = async (url: string, merge: FixMerge): Promise<FixRunning> => {
    version.asked.push(url);
    version.merges.push(merge);
    if (version.unknown !== null) return { unknown: version.unknown };
    return version.contains.has(url) ? "running" : "not-running";
  };
  const source = {
    read: async (key: string): Promise<Ticket | null> => {
      if (key !== DEPENDENCY_EPIC && tracker.unreadable) throw new Error("the tracker is down");
      return key === DEPENDENCY_EPIC ? ({ key, title: "Dependencies", team: "A11" } as Ticket) : ({ key, title: key, statusType: tracker.over.has(key) ? "completed" : "started" } as Ticket);
    },
    comment: async (key: string, body: string) => void tracker.comments.push({ key, body }),
    pullStates: async (keys: readonly string[]) => {
      if (tracker.pullsUnreadable) throw new Error("the tracker is down");
      return new Map(keys.flatMap((key) => (tracker.pulls[key] === undefined ? [] : [[key, tracker.pulls[key]!] as const])));
    },
  };
  const queued: string[][] = [];
  const logs: string[] = [];
  const waits = unroutedWaitSweep({
    store, source, fixRunning, statePath: waitsPathOf(queuePath), dependencyPath: join(stateDirectory, "tickets", DEPENDENCY_TICKETS_FILE), unanswered: () => [], now: () => clock.at, log: (line) => void logs.push(line), reads: new RepeatedReads({ now: () => clock.at, calls: createCallLedger(() => clock.at), log: (line) => void logs.push(line) }),
  });
  const dependencyWith = (repository: string | null) => boardDependencySweep({
    settings: { clones: {}, stateDir: stateDirectory, writer: { model: "opus", effort: "high" }, dependencyEpic: DEPENDENCY_EPIC, toolRepository: repository } as unknown as TicketSettings, source: source as never, codeHost: createFakeCodeHost("fake-worker"), store, queuePath, repositories: () => [],
    choice: () => ({ model: "sonnet", effort: "medium" }), queueTickets: (tickets: readonly Ticket[], _choice: RunChoice) => void queued.push(tickets.map(({ key }) => key)), wake: () => {}, now: () => clock.at, moreRequests: waits.requests,
  });
  let dependency = dependencyWith(toolRepository);
  const restartWith = (repository: string | null): void => { dependency = dependencyWith(repository); };
  const tick = async (): Promise<void> => { await waits.sweep(); await dependency(); };
  const filed = async (): Promise<void> => {
    store.set({ ...store.get(), entries: [unposted("A11-10")] });
    await fire();
    store.set(writerEnded(store.get(), store.get().writers![0]!.id, { ended: { tickets: [{ key: "A11-700", url: "https://linear.app/x/A11-700", inPick: true }] }, now: clock.at }));
    await tick();
  };
  const finish = (n: number, key: string) => store.set(writerEnded(store.get(), store.get().writers![n]!.id, { ended: { tickets: [{ key, url: `https://linear.app/x/${key}`, inPick: true }] }, now: clock.at }));
  const fire = async (): Promise<void> => {
    await tick();
    clock.at += FIRES_AFTER_MS;
    await tick();
    await tick();
  };
  const forgetPullStates = (): void => { delete (source as Partial<typeof source>).pullStates; };
  const versionUnknown = (why: string | null): void => { version.unknown = why; };
  const pullsUnreadable = (): void => { tracker.pullsUnreadable = true; };
  return { source, store, clock, tracker, version, queued, logs, restartWith, tick, fire, filed, finish, queuePath, forgetPullStates, versionUnknown, pullsUnreadable, requests: () => store.get().writers ?? [], record: () => loadState(join(stateDirectory, "tickets", DEPENDENCY_TICKETS_FILE)).tickets };
}

test("A11-461: a wait fires the signal after more than thirty minutes, naming what waits, since when and why, and not before", async () => {
  const harness = board();
  harness.store.set({ ...harness.store.get(), entries: [unposted("A11-10")] });
  await harness.tick();
  harness.clock.at += 30 * MIN;
  await harness.tick();
  assert.deepEqual(unroutedWaitsRoute(harness.queuePath, "GET", "/api/unrouted-waits")?.[1].firing, [], "thirty minutes exactly has not lasted more than thirty");
  assert.deepEqual(harness.requests(), []);
  harness.clock.at += MIN;
  await harness.tick();
  const view = unroutedWaitsRoute(harness.queuePath, "GET", "/api/unrouted-waits")?.[1];
  assert.equal(view?.signal, "unrouted-human-wait");
  assert.deepEqual(view?.firing.map(({ kind, ticket, what, why, since }) => ({ kind, ticket, what, why, since })),
    [{ kind: "verdict-not-posted", ticket: "A11-10", what: "the reviewer of A11-10's pull request", why: "verdict not posted: the reviewer ended without writing a verdict file", since: harness.clock.at - 31 * MIN }]);
  assert.ok(harness.logs.some((line) => line.includes("unrouted-human-wait") && line.includes("A11-10") && line.includes("ended without writing a verdict file")), "the board's log says it");
});

/**
 * Runs `act` with every write to stderr kept in `written`, and puts stderr back when it ends.
 * @param written where each write is kept
 * @param act the action whose writes are kept
 */
async function collectingStderr(written: string[], act: AsyncAction): Promise<void> {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((line: string) => { written.push(line); return true; }) as typeof process.stderr.write;
    await act();
  } finally {
    process.stderr.write = write;
  }
}

test("HEY-8: with tickets.toolRepository unset a wait that fires asks for no ticket, the board says so once, and nothing is recorded as asked", async () => {
  const harness = board(null);
  harness.store.set({ ...harness.store.get(), entries: [unposted("A11-10")] });
  const written: string[] = [];
  await collectingStderr(written, () => harness.fire());
  assert.deepEqual([harness.requests(), harness.record()], [[], {}]);
  assert.equal(written.filter((line) => /tickets\.toolRepository is not set/.test(line)).length, 1, "said once");
});

test("HEY-8: a recurrence while tickets.toolRepository is unset does not later file a case the closed ticket was already told of", async () => {
  const harness = board();
  await harness.filed();
  harness.tracker.over.add("A11-700");
  harness.restartWith(null);
  harness.store.set({ ...harness.store.get(), entries: [...harness.store.get().entries, unposted("A11-20")] });
  await harness.fire();
  harness.store.set({ ...harness.store.get(), entries: harness.store.get().entries.filter(({ ticket }) => ticket.key !== "A11-20") });
  harness.restartWith("a11ign/agent-org");
  await harness.fire();
  assert.equal(harness.requests().length, 1, "A11-10 was told to the closed ticket, and A11-20 has ended: nothing is filed");
  harness.store.set({ ...harness.store.get(), entries: [...harness.store.get().entries, unposted("A11-20")] });
  await harness.fire();
  nextGenerationNamesOnlyA11_20(harness);
});

test("A11-461: a kind with no open ticket is filed once with the Ticket mode label, naming no project, and queued", async () => {
  const harness = board();
  harness.store.set({ ...harness.store.get(), entries: [unposted("A11-10", "verdict not posted: `rm -rf` is the door's reply")] });
  await harness.fire();
  assert.equal(harness.requests().length, 1, "one request, however many ticks");
  const text = harness.requests()[0]!.request;
  assert.match(text, /^unattended: file one ticket for a kind of wait on a person that nothing routes\./);
  assert.ok(!text.includes("**Project:**") && text.includes("`Ticket mode` goal label"));
  assert.ok(text.includes("A11-10's pull request") && text.includes("waiting since"), "it describes the wait");
  assert.ok(!text.includes("`rm -rf`"), "the reviewer's own words are quoted as data, with no backtick of its own");
  assert.equal(harness.record()["unrouted-wait:verdict-not-posted:1"]?.state, "requested");
  harness.finish(0, "A11-700");
  await harness.tick();
  assert.deepEqual(harness.queued, [["A11-700"]], "the one ticket the writer made is queued");
});

test("A11-461: the same kind again while its ticket is open files no second ticket, and the open ticket gets a comment with the new case, once", async () => {
  const harness = board();
  await harness.filed();
  assert.equal(harness.tracker.comments.length, 0, "the case the ticket was filed for is in its text, not told again");
  harness.store.set({ ...harness.store.get(), entries: [...harness.store.get().entries, unposted("A11-20")] });
  await harness.fire();
  assert.equal(harness.requests().length, 1, "no second ticket is filed");
  assert.equal(harness.tracker.comments.length, 1, "and the new case is told once, not at every tick");
  assert.equal(harness.tracker.comments[0]!.key, "A11-700");
  assert.ok(harness.tracker.comments[0]!.body.includes("A11-20's pull request") && !harness.tracker.comments[0]!.body.includes("A11-10's pull request"));
});

test("A11-487: a closed kind's ticket whose only firing case it was already told of asks for no new ticket, and the case stays on the reading", async () => {
  const harness = board();
  await harness.filed();
  harness.tracker.over.add("A11-700");
  await harness.tick();
  await harness.tick();
  assert.equal(harness.requests().length, 1, "no second ticket for the case the closed ticket named");
  assert.equal(harness.record()["unrouted-wait:verdict-not-posted:2"], undefined, "the next generation is not asked for");
  assert.deepEqual(unroutedWaitsRoute(harness.queuePath, "GET", "/api/unrouted-waits")?.[1].firing.map(({ id }) => id), ["verdict-not-posted:A11-10"], "the case still shows on the signal's reading");
  assert.equal(harness.logs.filter((line) => line.includes("A11-700 is closed") && line.includes("verdict-not-posted:A11-10")).length, 1, "and it is logged once");
  assert.equal(harness.tracker.comments.length, 0, "a closed ticket is not commented on");
});

test("A11-487: the kind is filed again, as the next ticket naming only the new case, when a case the closed ticket was never told of fires", async () => {
  const shapes: [string, Record<string, PullState>, (b: ReturnType<typeof board>) => void][] = [
    ["a closed ticket that links no pull request", {}, () => {}],
    ["a closed ticket whose pull requests did not merge", { [FIX]: "closed", "https://github.com/a11ign/agent-org/pull/2146": "open" }, () => {}],
    ["a tracker that cannot say which pull requests a ticket links", {}, (each) => each.forgetPullStates()],
  ];
  for (const [shape, pulls, ready] of shapes) {
    await assertNewTicketNotTold(shape, pulls, ready);
  }
});

test("A11-461: a ticket the tracker cannot read is neither commented on nor filed over", async () => {
  const harness = board();
  await harness.filed();
  harness.tracker.unreadable = true;
  harness.store.set({ ...harness.store.get(), entries: [...harness.store.get().entries, unposted("A11-20")] });
  await harness.tick();
  harness.clock.at += 31 * MIN;
  await harness.tick();
  assert.deepEqual([harness.requests().length, harness.tracker.comments.length], [1, 0]);
  harness.tracker.unreadable = false;
  await harness.tick();
  assert.equal(harness.tracker.comments.length, 1, "the next tick that reads it comments");
});

test("A11-461: a wait that ends forgets its clock, so the same case later starts again", async () => {
  const harness = board();
  harness.store.set({ ...harness.store.get(), entries: [unposted("A11-10")] });
  await harness.tick();
  harness.store.set({ ...harness.store.get(), entries: [] });
  harness.clock.at += 40 * MIN;
  await harness.tick();
  assert.deepEqual(loadWaitsState(waitsPathOf(harness.queuePath)).seen, {});
  harness.store.set({ ...harness.store.get(), entries: [unposted("A11-10")] });
  await harness.tick();
  assert.deepEqual(loadWaitsState(waitsPathOf(harness.queuePath)).firing, [], "a case that ended and came back has not lasted");
});

test("A11-461: a case that ended and came back while its kind's ticket is open is told to that ticket again", async () => {
  const harness = board();
  await harness.filed();
  const comments: number[] = [];
  for (const keys of [["A11-20"], [], ["A11-20"]]) {
    await setCasesAndFire(harness, keys);
    comments.push(harness.tracker.comments.length);
  }
  assert.deepEqual(comments, [1, 1, 2], "told once; nothing while it is gone; told again when the same case returns");
});

/**
 * Sets the cases the store holds to `keys`, then runs one fire of the board.
 * @param harness the board to fire
 * @param keys the keys of the cases that are firing
 */
async function setCasesAndFire(harness: ReturnType<typeof board>, keys: readonly string[]): Promise<void> {
  harness.store.set({ ...harness.store.get(), entries: keys.map((key) => unposted(key)) });
  await harness.fire();
}

/** A board whose kind's ticket `A11-700` closed with `pulls` linked, and a case it was never told of, `A11-20`, firing; `ready` sets the board up first. */
async function recurring(pulls: Record<string, PullState>, ready: (b: ReturnType<typeof board>) => void = () => {}) {
  const harness = board();
  ready(harness);
  await harness.filed();
  harness.tracker.over.add("A11-700");
  harness.tracker.pulls["A11-700"] = pulls;
  harness.store.set({ ...harness.store.get(), entries: [...harness.store.get().entries, unposted("A11-20")] });
  await harness.fire();
  return harness;
}

const firingIds = (b: ReturnType<typeof board>) => unroutedWaitsRoute(b.queuePath, "GET", "/api/unrouted-waits")?.[1].firing.map(({ id }) => id);

test("A11-516: a new case of a kind whose ticket closed with a merged pull request the board's version does not contain asks for no ticket, stays on the reading, and is logged once", async () => {
  const harness = await recurring({ [FIX]: "merged" });
  await harness.tick();
  assert.equal(harness.requests().length, 1, "no second ticket while the fix is not running");
  assert.equal(harness.record()["unrouted-wait:verdict-not-posted:2"], undefined, "the next generation is not asked for");
  assert.deepEqual(firingIds(harness), ["verdict-not-posted:A11-10", "verdict-not-posted:A11-20"], "the case still shows on the signal's reading");
  assert.equal(harness.logs.filter((line) => line.includes(`A11-700 is closed by ${FIX}, which the version the board runs does not contain yet`) && line.includes("verdict-not-posted:A11-20")).length, 1, "and it is logged once");
  assert.ok(harness.version.asked.includes(FIX), "the board's version was asked about the closed ticket's pull request");
});

test("HEY-355: the board's version is asked about the merge commit the closed ticket's run log records", async () => {
  const harness = await recurring({ [FIX]: "merged" });
  harness.store.set({ ...harness.store.get(), runLog: { "A11-700": [{ kind: "merged", url: FIX, commit: "a".repeat(40), at: 1 }] } });
  await harness.tick();
  assert.deepEqual(harness.version.merges.at(-1), { key: "A11-700", commit: "a".repeat(40) });
});

test("A11-516: once the board runs a version that contains the closed ticket's pull request, a case that still fires asks for the next generation, naming the case", async () => {
  const harness = await recurring({ [FIX]: "merged" });
  assert.equal(harness.requests().length, 1, "held while the fix is not running");
  harness.version.contains.add(FIX);
  await harness.tick();
  await harness.tick();
  nextGenerationNamesOnlyA11_20(harness);
});

test("A11-516: when the board cannot tell whether its version contains the closed ticket's pull request, nothing is filed that tick and the sweep says why once", async () => {
  const harness = await recurring({ [FIX]: "merged" }, (each) => each.versionUnknown("git cannot read the history of v0.372.2"));
  await harness.tick();
  assert.equal(harness.requests().length, 1, "nothing is filed");
  assert.deepEqual(firingIds(harness), ["verdict-not-posted:A11-10", "verdict-not-posted:A11-20"]);
  assert.equal(harness.logs.filter((line) => line.includes("whether the board runs A11-700's fix cannot be told (git cannot read the history of v0.372.2), and until it can")).length, 1, "and says why once");
  harness.versionUnknown(null);
  harness.version.contains.add(FIX);
  await harness.tick();
  assert.equal(harness.requests().length, 2, "the next tick that can tell files it");
});

test("A11-516: a closed ticket whose pull requests the tracker cannot read files nothing that tick and says why once", async () => {
  const harness = await recurring({}, (each) => each.pullsUnreadable());
  await harness.tick();
  assert.equal(harness.requests().length, 1);
  assert.equal(harness.logs.filter((line) => line.includes("whether the board runs A11-700's fix cannot be told (its pull requests cannot be read: the tracker is down), and until it can")).length, 1);
});

test("HEY-272: a case on a kind's ticket the tracker does not have is commented three times over five ticks, and then recorded as told", async () => {
  const harness = board();
  await harness.filed();
  const gone = refusingWrite();
  harness.source.comment = gone.write;
  harness.store.set({ ...harness.store.get(), entries: [unposted("A11-10"), unposted("A11-20")] });
  await harness.fire();
  for (let at = 0; at < 4; at += 1) await harness.tick();
  assert.equal(gone.calls.length, 3);
  assert.ok(loadWaitsState(waitsPathOf(harness.queuePath)).kinds["verdict-not-posted"]?.reported.some((id) => id.includes("A11-20")));
});
