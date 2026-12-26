// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git, the tracker and the clock are injected; herdr's events come from a fake on a Unix socket in a temporary folder
/** HEY-281: a run herdr says changed is looked at at once, and a quick look never ends a run for what is missing. */
import { afterEach, test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { pauseQueue, resumeQueue } from "../queue/queue-transitions.ts";
import { ASK_USER, DANGEROUS_RM } from "../pane-screen/safety-prompt-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import type { AfterTest } from "./index.types.ts";
import type { HeldStart, Over } from "./looks.types.ts";
import { closedLine, exitedLine, fakeSocket, statusLine, within } from "./fake-socket.ts";
import { herdrEvents } from "./subscription.ts";
import assert from "node:assert/strict";

/** What the running test started, stopped after it. */
const stops: AfterTest[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

const KEY = "NBF-1";
const NAME = herdrName(KEY);
const PANE = "w1:p1";
const PARKED = { kind: "needs-human", reason: "which design?", escalation: "reserved" };

/** For a test whose claim holds no time: looks with next to no wait. The tests that say "within 2 s" run on the board's own timing. */
const SHORT = { gatherMs: 10, betweenMs: 10 };
const soon: Over = () => ({ lookTiming: SHORT });

/** {@link listening} with {@link KEY} started, its dependencies changed by `over`, and seen working by a pass. */
async function working(over?: Over) {
  const made = await listening([KEY], over);
  made.status.set(NAME, "working");
  await made.pool.tick();
  await made.pool.tick();
  assert.equal(made.run().phase, "running");
  return made;
}

/** A pool of the tickets `keys` that hears a fake herdr's events, its dependencies changed by `over`, its first pass done with no run started. */
async function listening(keys: readonly string[] = [KEY], over: Over = () => ({})) {
  const socket = await fakeSocket([PANE]);
  const clock = { at: 100 };
  const fixture = poolFixture({ keys, max: keys.length, now: () => clock.at });
  const events = herdrEvents({ path: socket.path, log: () => {}, timing: { retryMs: 200, maxRetryMs: 200, settledMs: 60_000 } });
  const pool = fixture.restart({ herdrEvents: events, ...over(fixture) });
  stops.push(async () => {
    pool.endStarts();
    await socket.down();
  });
  fixture.store.set(pauseQueue(fixture.store.get()));
  await pool.ensureSession();
  await pool.tick();
  fixture.store.set(resumeQueue(fixture.store.get()));
  await within(1_000, "the subscription", () => socket.live().length === 1);
  const listings = (): number => fixture.herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("list")).length;
  const prompts = (): number => fixture.herdr.calls.filter((arguments_) => arguments_.includes("prompt")).length;
  const outcome = (written: object): void => writeFileSync(join(ticketDirectory(fixture.settings, KEY), OUTCOME_FILE), JSON.stringify(written));
  const looked = async (line: object): Promise<void> => {
    const before = listings();
    socket.emit(line);
    await within(2_000, "the look", () => listings() > before);
    await new Promise((done) => setTimeout(done, 50));
  };
  return { ...fixture, pool, socket, clock, listings, prompts, outcome, looked, run: () => fixture.entry(KEY) };
}

test("HEY-281: a run that goes idle with an outcome is settled within 2 s", async () => {
  const made = await working();
  made.status.set(NAME, "idle");
  made.outcome(PARKED);
  made.socket.emit(statusLine(PANE, "idle"));
  await within(2_000, "the settle", () => made.run().phase === "finished");
  assert.equal(made.run().outcome?.kind, "needs-human");
});

test("HEY-281: a run that blocks at a dialog is read within 2 s", async () => {
  const made = await working();
  made.status.set(NAME, "blocked");
  made.socket.emit(statusLine(PANE, "blocked"));
  await within(2_000, "the look", () => made.run().waiting === true);
  assert.equal(made.run().phase, "running");
});

test("HEY-281: a run that exits is read within 2 s, and a pass ends it only once it is 10 s gone", async () => {
  const made = await working();
  made.status.delete(NAME);
  await made.looked(exitedLine(PANE));
  await made.looked(closedLine(PANE));
  assert.equal(made.run().phase, "running", "two quick looks are one sighting");
  await made.pool.tick();
  assert.equal(made.run().phase, "running", "a pass right after a quick look is not a second sighting");
  made.clock.at += 10_000;
  await made.pool.tick();
  assert.equal(made.run().outcome?.kind, "crashed");
});

test("HEY-281: a quick look's miss after a pass's own keeps the next pass from ending the run for 10 s", async () => {
  const made = await working(soon);
  made.status.delete(NAME);
  await made.pool.tick();
  await made.looked(exitedLine(PANE));
  await made.pool.tick();
  assert.equal(made.run().phase, "running");
  made.clock.at += 10_000;
  await made.pool.tick();
  assert.equal(made.run().outcome?.kind, "crashed");
});

test("HEY-281: a parked run missing from two quick looks keeps its workspace", async () => {
  const made = await working(soon);
  made.status.set(NAME, "idle");
  made.outcome(PARKED);
  await made.pool.tick();
  assert.equal(made.run().workspace, "w1", "parked, its agent kept");
  made.status.delete(NAME);
  await made.looked(exitedLine(PANE));
  await made.looked(closedLine(PANE));
  assert.equal(made.run().workspace, "w1");
});

test("HEY-281: a run is settled within 2 s while another is starting", async () => {
  const held: HeldStart = { hold: false };
  const made = await listening([KEY, "NBF-2"], (fixture) => ({
    herdrAsync: async (arguments_) => {
      const isSecondStart = ["agent", "start", herdrName("NBF-2")].every((word) => arguments_.includes(word));
      if (isSecondStart && held.hold) await new Promise<void>((done) => { held.release = done; });
      return fixture.herdr.run(arguments_);
    },
  }));
  held.hold = true;
  made.status.set(NAME, "working");
  const pass = made.pool.tick();
  await within(2_000, "the held start", () => held.release !== undefined && made.run().phase === "running");
  made.status.set(NAME, "idle");
  made.outcome(PARKED);
  made.socket.emit(statusLine(PANE, "idle"));
  await within(2_000, "the settle", () => made.run().phase === "finished");
  assert.equal(made.entry("NBF-2").phase, "starting", "the other run is still opening");
  held.release!();
  await pass;
});

test("HEY-281: a run that stops with no outcome is not ended by a quick look, and the next pass ends it as before", async () => {
  const made = await working(soon);
  made.status.set(NAME, "done");
  await made.looked(statusLine(PANE, "done"));
  assert.deepEqual([made.run().phase, made.run().fallbacks], ["running", undefined]);
  await made.pool.tick();
  assert.deepEqual(made.run().fallbacks, ["no-outcome"]);
});

test("HEY-281: a repeated or reordered event changes nothing", async () => {
  const made = await working(soon);
  const before = JSON.stringify(made.store.get());
  for (const status of ["idle", "idle", "blocked", "done"]) await made.looked(statusLine(PANE, status));
  assert.equal(JSON.stringify(made.store.get()), before, "the status comes from the listing, which says working");
  assert.equal(made.prompts(), 0);
});

test("HEY-281: quick looks send no prompt for a wait, so a refused one uses up no wake try", async () => {
  const refusing = { on: false };
  const made = await working((fixture) => ({
    lookTiming: SHORT,
    herdrAsync: async (arguments_) => {
      if (refusing.on && arguments_.includes("prompt")) throw new Error("agent_busy");
      return fixture.herdr.run(arguments_);
    },
  }));
  refusing.on = true;
  made.clock.at = 100_000_000;
  made.status.set(NAME, "idle");
  made.outcome({ kind: "working", reason: "the job runs", waitingOn: "job", until: "1970-01-01T00:00:00.001Z" });
  for (let look = 0; look < 3; look += 1) await made.looked(statusLine(PANE, "idle"));
  assert.equal(made.run().working?.reason, "the job runs", "the note is recorded");
  assert.equal(made.run().working?.wakeTries, undefined);
  await made.pool.tick();
  assert.equal(made.run().working?.wakeTries, 1, "a pass's refused prompt is counted, as before");
});

test("HEY-281: a safety prompt still on screen a moment after a quick look declined it is not declined again", async () => {
  const made = await working(soon);
  made.status.set(NAME, "blocked");
  made.herdr.screens.set(PANE, DANGEROUS_RM);
  await made.looked(statusLine(PANE, "blocked"));
  await made.looked(statusLine(PANE, "blocked"));
  await made.pool.tick();
  assert.equal(made.run().declined?.count, 1);
  assert.equal(made.herdr.calls.filter((arguments_) => arguments_.includes("send-keys")).length, 1);
});

test("HEY-281: a quick look does not decline again what a pass just declined, and does decline another command", async () => {
  const made = await working(soon);
  made.status.set(NAME, "blocked");
  made.herdr.screens.set(PANE, DANGEROUS_RM);
  await made.pool.tick();
  await made.looked(statusLine(PANE, "blocked"));
  assert.equal(made.run().declined?.count, 1);
  made.herdr.screens.set(PANE, DANGEROUS_RM.replaceAll("*.done", "*.kept"));
  await made.looked(statusLine(PANE, "blocked"));
  assert.equal(made.run().declined?.count, 2);
});

test("HEY-281: a quick look does not tell a run of a declined prompt: the next pass does", async () => {
  const refusing = { on: true };
  const made = await working((fixture) => ({
    lookTiming: SHORT,
    herdrAsync: async (arguments_) => {
      if (refusing.on && arguments_.includes("prompt")) throw new Error("agent_blocked");
      return fixture.herdr.run(arguments_);
    },
  }));
  made.status.set(NAME, "blocked");
  made.herdr.screens.set(PANE, DANGEROUS_RM);
  await made.pool.tick();
  refusing.on = false;
  made.status.set(NAME, "idle");
  await made.looked(statusLine(PANE, "idle"));
  assert.equal(made.run().declined?.told, false);
  await made.pool.tick();
  assert.equal(made.run().declined?.told, true);
});

test("HEY-281: quick looks count no sighting of a dialog the board cannot classify, so a fresh agent still takes two passes", async () => {
  const made = await working(soon);
  made.status.set(NAME, "blocked");
  made.herdr.screens.set(PANE, ASK_USER);
  await made.looked(statusLine(PANE, "blocked"));
  await made.looked(statusLine(PANE, "blocked"));
  await made.pool.tick();
  assert.deepEqual([made.run().phase, made.run().fallbacks], ["running", undefined]);
  await made.pool.tick();
  assert.deepEqual(made.run().fallbacks, ["unknown-dialog"]);
});

test("HEY-281: a quick look leaves a run not yet seen up to its start and the pass", async () => {
  const made = await listening([KEY], soon);
  await made.pool.tick();
  made.status.set(NAME, "idle");
  made.outcome(PARKED);
  await made.looked(statusLine(PANE, "idle"));
  assert.equal(made.run().phase, "running");
});

test("HEY-281: with the subscription dropped the timer's pass still finds the change, and a new connection asks for a pass", async () => {
  const made = await working();
  await made.socket.down();
  made.status.set(NAME, "idle");
  made.outcome(PARKED);
  await made.pool.tick();
  assert.equal(made.run().phase, "finished");
  const before = made.listings();
  await made.socket.listen();
  await within(2_000, "the pass the new connection asks for", () => made.listings() > before);
});

test("a look waits for the timing the pool was given, and not for the board's own", async () => {
  const made = await working(() => ({ lookTiming: { gatherMs: 60_000, betweenMs: 60_000 } }));
  const before = made.listings();
  made.socket.emit(statusLine(PANE, "idle"));
  await new Promise((done) => setTimeout(done, 1_500));
  assert.equal(made.listings(), before, "the board's own timing makes the look after 300 ms");
});
