/**
 * HEY-629: a decision recorded on a ticket is told to its live run's session, once. The pool is `poolFixture`'s over its fake herdr, and a decision is posted through the board's own `decision` route.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool-herdr.ts";
import { batchDirectory } from "../pool/pool-paths.ts";
import { markOutcomeStale } from "../pool-settle/pool-outcome.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { Board } from "../server/board-types.types.ts";
import { queueActionOf } from "../server/queue-run-actions.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { Answered, BoardParts, Fixture, FixtureGiven, HeldText, Made, NotReached, Posted, Posting } from "./tell-decision.test.types.ts";
import { tellDecision, tellOwedDecisions } from "./tell-decision.ts";

const KEY = "NBF-1";
const BEFORE = "Fix the toast.\n\n## Decisions (the chairman, 2026-10-24)\n\n* **Decision:** Keep the ruleset.\n";
const DECISION = "No new capture.";
const DIALOG = [" Do you want to proceed?", " ❯ 1. Yes", "   2. No, and tell Claude what to do differently (esc)"].join("\n");
const OWED = `${BEFORE}* **Decision:** ${DECISION}\n`;
const clock = { ms: Date.UTC(2026, 9, 26) };
const failingTelling = () => Promise.reject(new Error("no herdr\nmore"));

/** Exactly one line was typed for `made`'s run, it names a file that holds the decision, and it is logged as the board's. */
function assertToldOnce(made: Made): void {
  assert.equal(made.lines().length, 1);
  const [line] = made.lines();
  assert.ok(line.every((part) => !part.includes("\n")), "one line");
  assert.ok(namedFile(line).includes(DECISION));
  assert.ok(logOf(made.fixture.store.get(), KEY).some((event) => event.kind === "pane-input" && event.by === "board"));
}

/** The file the typed `line` names, read. */
function namedFile(line: readonly string[]): string {
  const path = /Read (\S+) before/.exec(line.join(" "))?.[1] ?? "";
  return readFileSync(path, "utf8");
}

test("a working run is told once, in one line, of a decision", async () => {
  const made = await workingRun();
  assert.deepEqual(await made.post(), { status: 200, session: { kind: "told" } });
  assertToldOnce(made);
  assert.ok(made.entry().briefedAgainst?.description.includes(DECISION));
});

test("a planning run is told as a worker is", async () => {
  const made = await workingRun({ planFirst: [KEY] });
  assert.ok(made.entry().plan, "it is a planning run");
  assert.deepEqual(await sessionOf(made), { kind: "told" });
  assertToldOnce(made);
});

test("a planner's round is told, and only what its planner read moves", async () => {
  const made = await workingRun();
  made.change({ review: [{ repo: "r", url: "https://github.com/x/r/pull/1" }], standoff: { stage: "planner" } as Entry["standoff"] });
  assert.deepEqual(await sessionOf(made), { kind: "told" });
  assert.ok(made.entry().plannerRead?.description.includes(DECISION));
  assert.equal(made.entry().briefedAgainst?.description, BEFORE);
});

test("a run on a declared wait is told without waiting for its wake", async () => {
  const made = await workingRun();
  const outcome = { kind: "working", reason: "the capture runs", waitingOn: "the capture", until: new Date(clock.ms + 3_600_000).toISOString() };
  writeFileSync(join(ticketDirectory(made.fixture.settings, KEY), "outcome.json"), JSON.stringify(outcome));
  made.see("idle");
  await made.tick();
  assert.equal(made.entry().phase, "running");
  assert.deepEqual(await sessionOf(made), { kind: "told" });
  assertToldOnce(made);
});

test("a starting run is told once it can take words", async () => {
  const made = boardOf();
  await made.tick();
  const { session } = await made.post();
  assert.equal(session.kind, "not-told");
  assert.match(session.why ?? "", /starting/);
  assert.equal(made.lines().length, 0);
  made.see("working");
  await made.tick();
  assertToldOnce(made);
});

test("a run whose brief already holds the decision is told nothing", async () => {
  const made = boardOf();
  assert.equal(await kindOf(made), "no-live-run");
  await made.tick();
  made.see("working");
  await made.tick();
  await made.tick();
  assert.equal(made.lines().length, 0);
});

test("the same decision is never told twice to one run", async () => {
  const made = await workingRun();
  await made.post();
  const again = await made.post();
  assert.deepEqual(again.session, { kind: "not-told", why: "its session was given this Decision already" });
  await made.pool.refreshTracker();
  await made.tick();
  const restarted = made.fixture.restart({});
  await restarted.tick();
  await poolWorkSettled();
  assert.equal(made.lines().length, 1);
  assert.equal(made.fixture.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.some((part) => part.includes("ticket-changed"))).length, 0);
});

const NOT_REACHED: readonly NotReached[] = [
  [{ talk: true }, "not-told", /talk session/],
  [{ talk: true, phase: "queued" }, "not-told", /talk session/],
  [{ phase: "finished" }, "not-told", /waits on a person: answer it, or use respond or retry/],
  [{ phase: "finished", workspace: undefined }, "no-live-run", /finished/],
  [{ phase: "queued" }, "no-live-run", /queued/],
  [{ briefedAgainst: undefined }, "not-told", /which text/],
  [{ waiting: true }, "not-told", /prompt/],
  [{ phase: "starting" }, "not-told", /starting/],
];

test("a run that is not reached says why, and the ticket holds the decision", async () => {
  for (const row of NOT_REACHED) await assertNotReached(row);
});

/** A working run changed by `row`'s patch is typed nothing, and the answer has the row's kind and reason. */
async function assertNotReached(row: NotReached): Promise<void> {
  const [patch, kind, why] = row;
  const made = await workingRun();
  made.change(patch);
  const { status, session } = await made.post();
  assert.equal(status, 200);
  assert.equal(session.kind, kind, JSON.stringify(patch));
  assert.match(session.why ?? "", why);
  assert.equal(made.lines().length, 0);
  assert.ok(made.held.description.includes(DECISION));
}

/** A board whose run is started and seen working, started as `given` says. */
async function workingRun(given: FixtureGiven = {}) {
  const made = boardOf(given);
  await made.tick();
  made.see("working");
  await made.tick();
  assert.equal(made.entry().phase, "running");
  return made;
}

/** A board over a real pool and fake herdr whose NBF-1 ticket the tracker holds, not yet started; the keys of `planFirst` are planned first. */
function boardOf({ planFirst = [] }: FixtureGiven = {}) {
  const held = { description: BEFORE };
  const source = trackerOver(held);
  const fixture = poolFixture({ keys: [KEY], planFirst, now: () => clock.ms, descriptions: { [KEY]: BEFORE }, source });
  const refuse = { on: false };
  const pool = fixture.restart({ herdr: (arguments_: string[]) => {
    if (refuse.on && arguments_.includes("prompt")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: "agent_blocked" } }) });
    return fixture.herdr.run(arguments_);
  } });
  const board = { store: fixture.store, pool, source, now: () => clock.ms, settings: fixture.settings, wake: () => {} } as unknown as Board;
  return { ...readsOf(fixture), ...actsOn({ fixture, pool, board, held }), fixture, pool, held, refuse };
}

/** What a test reads of the pool's `fixture`: the run's entry and the Decision lines typed. */
function readsOf(fixture: Fixture) {
  const entry = (): Entry => fixture.store.get().entries[0];
  const lines = () => fixture.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.some((part) => part.includes("a new Decision stands")));
  return { entry, lines };
}

/** What a test does to the board of `parts`: passes, decisions posted, and changes to the run and its pane. */
function actsOn(parts: BoardParts) {
  const { fixture, pool, board, held } = parts;
  const { entry } = readsOf(fixture);
  const tick = async (): Promise<void> => { clock.ms += 60_000; await pool.tick(); await poolWorkSettled(); };
  const post = async (posting: Posting = {}): Promise<Posted> => {
    const { text = DECISION, over = {} } = posting;
    const [status, body] = await queueActionOf({ board: { ...board, pool: { ...board.pool, ...over } }, verb: "decision", key: KEY, body: { text } }) ?? [0, {}];
    await poolWorkSettled();
    return { status, session: (body as Answered).session };
  };
  const change = (patch: Partial<Entry>): void => { const queue = fixture.store.get(); fixture.store.set({ ...queue, entries: [{ ...entry(), ...patch }] }); };
  const owe = (): void => { Object.assign(held, { description: OWED }); change({ ticket: { ...entry().ticket, description: OWED } }); };
  const see = (status: string): void => { fixture.status.set(labelOf(fixture), status); };
  const show = (screen: string): void => { fixture.herdr.screens.set(String(entry().pane), screen); };
  return { tick, post, change, owe, see, show };
}

/** The herdr label of the workspace `fixture`'s pool opened. */
function labelOf(fixture: Fixture): string {
  const created = fixture.herdr.calls.find((each) => each.includes("create")) ?? [];
  return String(created[created.indexOf("--label") + 1]);
}

/** The fake tracker holding NBF-1, whose description is `held`'s. */
function trackerOver(held: HeldText): TicketSource {
  const fake = createFakeTracker([fakeTicket(KEY, { description: BEFORE })]);
  return { ...fake,
    read: async (key) => { const ticket = await fake.read(key); return ticket === null ? null : { ...ticket, description: held.description }; },
    texts: async (keys) => new Map(keys.map((key) => [key, { description: held.description, updatedAt: new Date(clock.ms).toISOString() }])),
    viewer: async () => "Dana Beck",
    updateTicketText: async (_key, text) => { Object.assign(held, { description: text.description ?? held.description }); } };
}

test("a ticket with no run answers no-live-run", async () => {
  const made = boardOf();
  made.fixture.store.set({ ...made.fixture.store.get(), entries: [] });
  assert.deepEqual(await sessionOf(made), { kind: "no-live-run", why: "no run of it is on the board" });
  assert.ok(made.held.description.includes(DECISION));
});

test("a pane showing a dialog is typed nothing, and is told once it is free", async () => {
  const made = await workingRun();
  made.see("idle");
  made.show(DIALOG);
  const { session } = await made.post();
  assert.equal(session.kind, "not-told");
  assert.match(session.why ?? "", /shows a dialog.*the board tries again/);
  assert.equal(made.lines().length, 0);
  assert.equal(made.entry().briefedAgainst?.description, BEFORE);
  made.show("");
  made.see("working");
  await made.tick();
  await made.tick();
  assertToldOnce(made);
});

test("a prompt herdr refuses is not recorded as told, and is tried again at a pass", async () => {
  const made = await workingRun();
  made.refuse.on = true;
  const { session } = await made.post();
  assert.match(session.why ?? "", /did not take the text.*the board tries again/);
  assert.deepEqual(addedFiles(made), [], "a line that was not typed leaves no file");
  assert.equal(made.entry().briefedAgainst?.description, BEFORE);
  made.refuse.on = false;
  await made.tick();
  assert.equal(made.entry().briefedAgainst?.description.includes(DECISION), true);
});

test("HEY-348: a told run with an open pull request still holds the decision for a merge", async () => {
  const made = await workingRun();
  made.change({ opened: [{ repo: "r", url: "https://github.com/x/r/pull/1" }] });
  await made.post();
  assert.ok(logOf(made.fixture.store.get(), KEY).some((event) => event.kind === "decision-held"));
});

test("an idle run told on a pass is not ended as no-outcome on that pass", async () => {
  const made = await workingRun();
  made.refuse.on = true;
  await made.post();
  made.refuse.on = false;
  made.see("idle");
  await made.tick();
  assert.equal(made.lines().length > 0, true);
  assert.equal(made.entry().phase, "running");
});

test("a run that ended while the line was being typed has no telling recorded", async () => {
  const made = await workingRun();
  const pool = made.fixture.restart({ wait: async () => { made.change({ phase: "finished" }); } });
  made.owe();
  assert.deepEqual(await pool.tellDecision(KEY), { kind: "told" });
  assert.equal(made.entry().briefedAgainst?.description, BEFORE);
  assert.equal(made.entry().ticketChanges, undefined);
});

test("a run that reads working over a prompt the board could not read again is typed nothing until that is over", async () => {
  const made = await workingRun();
  const restarted = made.fixture.restart({});
  const tick = async (): Promise<void> => { await restarted.tick(); await poolWorkSettled(); };
  made.change({ waiting: true });
  made.fixture.herdr.reading.refusal = "unreadable";
  await tick();
  made.change({ waiting: false });
  const { session } = await made.post({ over: { tellDecision: restarted.tellDecision } });
  assert.match(session.why ?? "", /shows a prompt/);
  assert.equal(made.lines().length, 0);
  made.fixture.herdr.reading.refusal = null;
  await tick();
  await tick();
  assertToldOnce(made);
});

test("two tellings at once type one line", async () => {
  const made = await workingRun();
  made.owe();
  const answers = await Promise.all([made.pool.tellDecision(KEY), made.pool.tellDecision(KEY)]);
  assert.deepEqual(answers, [{ kind: "told" }, { kind: "not-told", why: "the board is sending its run a change of the ticket now, and tries again" }]);
  assert.equal(made.lines().length, 1);
});

test("a decision that lands while a line is being typed is told at the next pass", async () => {
  const made = await workingRun();
  const second = `${OWED}* **Decision:** Ship it.\n`;
  const land = async (): Promise<void> => {
    Object.assign(made.held, { description: second });
    made.change({ ticket: { ...made.entry().ticket, description: second, updatedAt: new Date(clock.ms + 1000).toISOString() } });
  };
  const pool = made.fixture.restart({ wait: land });
  made.owe();
  await pool.tellDecision(KEY);
  assert.equal(made.entry().ticket.description, second, "the copy of the ticket does not go back");
  assert.equal(made.entry().briefedAgainst?.description, OWED);
  await made.tick();
  assert.equal(made.lines().length, 2);
});

test("a run whose result the board is still recording is typed nothing", async () => {
  const made = await workingRun();
  made.owe();
  for (const retries of ["attachRetries", "writeRetries"] as const) await assertNotToldWhile(made, retries);
  assert.equal(made.lines().length, 0);
});

/** A pool that holds the run's name among its `retries` of `made`'s result types nothing. */
async function assertNotToldWhile(made: Made, retries: "attachRetries" | "writeRetries"): Promise<void> {
  const context = newPoolContext(made.fixture.store, made.fixture.deps({}));
  context[retries].set(herdrName(KEY), { failures: 1, since: 0, at: 0 } as never);
  const { kind } = await tellDecision(context, KEY);
  assert.equal(kind, "not-told");
}

/** Write the outcome a worker ends its run with into `made`'s run folder. */
function writeResult(made: Pick<Made, "fixture">): void {
  writeFileSync(join(ticketDirectory(made.fixture.settings, KEY), "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: [{ repo: "r", url: "https://github.com/x/r/pull/1" }] }));
}

test("HEY-666: a run that has written its final result is typed nothing, and its given text stays", async () => {
  const made = await workingRun();
  writeResult(made);
  made.owe();
  assert.deepEqual(await made.pool.tellDecision(KEY), { kind: "not-told", why: "its run has written its result, which the board is still recording" });
  assert.equal(made.lines().length, 0);
  assert.equal(made.entry().briefedAgainst?.description, BEFORE);
});

test("HEY-666: a result written while the line is being sent leaves the given text as it was", async () => {
  const made = await workingRun();
  const pool = made.fixture.restart({ herdr: (arguments_: string[]) => {
    if (arguments_.includes("prompt")) writeResult(made);
    return made.fixture.herdr.run(arguments_);
  } });
  made.owe();
  assert.deepEqual(await pool.tellDecision(KEY), { kind: "told" });
  assert.equal(made.lines().length, 1);
  assert.equal(made.entry().briefedAgainst?.description, BEFORE);
  assert.equal(made.entry().ticketChanges, undefined);
});

test("HEY-666: a run sent back for another result is told, whatever its old outcome says", async () => {
  const made = await workingRun();
  writeResult(made);
  markOutcomeStale(ticketDirectory(made.fixture.settings, KEY), Date.now() + 60_000);
  made.owe();
  assert.deepEqual(await made.pool.tellDecision(KEY), { kind: "told" });
  assertToldOnce(made);
});

/** The files a telling wrote into `made`'s run folder. */
function addedFiles(made: Made): string[] {
  return readdirSync(ticketDirectory(made.fixture.settings, KEY)).filter((name) => name.startsWith("decision-added-"));
}

test("a done agent told on a pass is not ended as no-outcome on that pass", async () => {
  const made = await workingRun();
  made.refuse.on = true;
  await made.post();
  made.refuse.on = false;
  made.see("done");
  const { workspace } = made.entry();
  await made.tick();
  assert.equal(made.lines().length > 0, true);
  assert.deepEqual([made.entry().phase, made.entry().workspace], ["running", workspace], "no fresh agent is started in its place");
});

test("a pass types nothing to a run whose given text the board does not know", async () => {
  const made = await workingRun();
  made.change({ briefedAgainst: undefined });
  made.owe();
  await made.tick();
  assert.equal(made.lines().length, 0);
  assert.equal(made.entry().phase, "running");
});

test("the lines that differ leave out the board's own records", async () => {
  const made = await workingRun();
  const description = `${OWED}* **Decision:** Moved to Todo: asked\n`;
  made.change({ boardRecords: ["Moved to Todo: asked"], ticket: { ...made.entry().ticket, description } });
  await made.pool.tellDecision(KEY);
  const [differing] = namedFile(made.lines()[0]).split("## The description now", 1);
  assert.ok(differing.includes(DECISION));
  assert.ok(!differing.includes("Moved to Todo"));
});

test("a refusal met again and again is logged once, and a telling that throws is logged", async () => {
  const made = await workingRun();
  const { written, restore } = capturedStderr();
  const said = () => written.filter((line) => line.includes("could not be told of its new Decision: herdr")).length;
  made.refuse.on = true;
  await made.post();
  assert.equal(said(), 1);
  await made.post();
  await made.post({ over: { tellDecision: failingTelling } });
  assert.equal(said(), 1);
  assert.equal(written.filter((line) => line.includes("its run could not be told of its new Decision: no herdr")).length, 1);
  restore();
});

/** Keeps what is written to stderr from now until `restore`. */
function capturedStderr() {
  const write = process.stderr.write;
  const written: string[] = [];
  process.stderr.write = ((line: string) => { written.push(line); return true; }) as typeof process.stderr.write;
  return { written, restore: () => { process.stderr.write = write; } };
}

test("the telling is saved as the line is sent, so a board stopped during the wait does not type it again", async () => {
  const made = await workingRun();
  let savedAtWait: string | undefined;
  const pool = made.fixture.restart({ wait: async () => { savedAtWait = made.entry().briefedAgainst?.description; } });
  made.owe();
  await pool.tellDecision(KEY);
  assert.equal(savedAtWait, OWED);
});

test("a planner's round that ended while the line was being typed has no telling recorded", async () => {
  const made = await workingRun();
  made.change({ review: [{ repo: "r", url: "https://github.com/x/r/pull/1" }], standoff: { stage: "planner" } as Entry["standoff"] });
  made.owe();
  const pool = made.fixture.restart({ wait: async () => { made.change({ phase: "finished" }); } });
  await pool.tellDecision(KEY);
  assert.equal(made.entry().plannerRead, undefined);
});

test("an entry the board wrote for the record owes a run no line", async () => {
  const made = await workingRun();
  const description = `${BEFORE}* **Decision:** Moved to Todo: asked\n`;
  made.change({ boardRecords: ["Moved to Todo: asked"], ticket: { ...made.entry().ticket, description } });
  await made.tick();
  assert.equal(made.lines().length, 0);
});

test("a batched run counts as told when its first ticket was, whatever the next is owed", async () => {
  const made = await workingRun();
  made.owe();
  const first = { ...made.entry(), batch: KEY };
  const second = { ...first, ticket: { ...first.ticket, key: "NBF-2", description: BEFORE } };
  made.fixture.store.set({ ...made.fixture.store.get(), entries: [first, second] });
  mkdirSync(batchDirectory(made.fixture.settings, KEY), { recursive: true });
  const context = newPoolContext(made.fixture.store, made.fixture.deps({}));
  assert.equal(await tellOwedDecisions(context, first, { name: herdrName(KEY), resumed: new Set() }), true);
});

test("a pass tells every ticket of a batched run that is owed a decision", async () => {
  const made = await workingRun();
  const first = made.entry();
  const second = { ...first, batch: KEY, ticket: { ...first.ticket, key: "NBF-2", description: OWED } };
  made.fixture.store.set({ ...made.fixture.store.get(), entries: [{ ...first, batch: KEY }, second] });
  mkdirSync(batchDirectory(made.fixture.settings, KEY), { recursive: true });
  await made.tick();
  assert.equal(made.lines().length, 1);
  assert.ok(made.lines()[0].some((part) => part.includes("stands on NBF-2")));
});

test("the route answers 200 when the telling throws, and says nothing of a session for a board that tells none or a refused decision", async () => {
  const made = await workingRun();
  const thrown = await made.post({ over: { tellDecision: failingTelling } });
  assert.deepEqual(thrown.session, { kind: "not-told", why: "no herdr" });
  const untold = await made.post({ over: { tellDecision: undefined } });
  assert.equal(untold.session, undefined);
  const refused = await made.post({ text: "" });
  assert.equal(refused.status, 400);
  assert.equal(refused.session, undefined);
});

/** The kind of the session {@link sessionOf} answers for `made`. */
async function kindOf(made: Made): Promise<string> {
  const { kind } = await sessionOf(made);
  return kind;
}

/** The session the next decision posted to `made` answers. */
async function sessionOf(made: Made): Promise<Posted["session"]> {
  const { session } = await made.post();
  return session;
}
