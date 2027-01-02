/** HEY-497: what "How work flows" is read from is read beside the minute's send, when it is due, and a part that fails costs only itself */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { queueOf, statusText } from "../claude-limits/reading.test.support.ts";
import { LIMITS_FILE } from "../claude-limits/status-line.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { keepAnswer } from "../retro-figures/kept-answers.ts";
import { retroEventsPath } from "../retro-figures/record.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import type { OriginRun } from "../reviewer-port/reviewer-port.types.ts";
import { transcriptOf, turn, writeAt } from "../skill-cost/weekly/week.test.support.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { answerOf, valuesOf } from "./flow-figures.test.support.ts";
import { flowFigures } from "./flow-figures.ts";
import type { ClockedRead, PartRead, TestClock } from "./flow-figures.types.ts";
import { allFlowReadsSettled, flowReadsOf, flowReadsSettled } from "./flow-reads.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-27T12:00:00Z");

test("Codex's limits are read for a board whose reviewer is atomic, again after 5 minutes and not before", async () => {
  const home = temporaryDirectory("codex-home-");
  await withCodexHome(home, () => withDateNow((clock) => assertReadAgainAfterFiveMinutes(home, clock)));
});

test("the send takes what is kept, and the stage times are worked out again once an hour", async () => {
  const clock = { now: NOW };
  const pool = board(clock);
  pool.queuedFor(5);
  assert.deepEqual(pool.sent(), []);
  await flowReadsSettled(pool.context);
  assert.deepEqual(pool.sent(), ["app queued median = 300", "app queued nine_in_ten = 300"]);
  pool.queuedFor(10);
  clock.now += HOUR - 1;
  await read(pool);
  assert.equal(pool.sent()[0], "app queued median = 300");
  clock.now += 1;
  await read(pool);
  assert.equal(pool.sent()[0], "app queued median = 600");
});

test("HEY-678: the skill cost is read off the board's thread, once an hour, from the sessions of the last 7 days", async () => {
  const clock = { now: NOW };
  const pool = board(clock);
  const write = (input: number) => writeAt(transcriptOf(pool.context.transcripts, "T-1"), turn("m1", input, { skills: ["clean-code-review"] }), clock.now);
  writeAt(transcriptOf(pool.context.transcripts, "T-2"), turn("m2", 7, { skills: ["clean-code-review"] }), NOW - 7 * 24 * HOUR - 1000);
  const sent = () => valuesOf(flowFigures("h", flowReadsOf(pool.context)), "atomaut_skill_tokens_7d").filter((line) => line.includes(" carried "));
  write(100);
  assert.deepEqual(sent(), []);
  await flowReadsSettled(pool.context);
  assert.deepEqual(sent(), ["clean-code-review carried = 100"]);
  write(2000);
  clock.now += HOUR - 1;
  await read(pool);
  assert.deepEqual(sent(), ["clean-code-review carried = 100"]);
  clock.now += 1;
  await read(pool);
  assert.deepEqual(sent(), ["clean-code-review carried = 2000"]);
});

test("HEY-678: a skill cost that cannot be read costs only itself, and is logged once while it keeps failing", async () => {
  const clock = { now: NOW };
  const pool = board(clock);
  pool.queuedFor(5);
  writeFileSync(pool.context.transcripts, "no folder");
  const lines = await logged(async () => { await read(pool); clock.now += HOUR; await read(pool); });
  assert.equal(lines.filter((line) => line.includes("monitoring:")).length, 1);
  assert.match(lines.join("\n"), /monitoring: the skill cost could not be read/);
  assert.equal(flowReadsOf(pool.context).skills, undefined);
  assert.equal(pool.sent()[0], "app queued median = 300");
});

/** Run `act` with `CODEX_HOME` set to `home`. */
async function withCodexHome(home: string, act: PartRead): Promise<void> {
  const before = process.env.CODEX_HOME;
  try {
    process.env.CODEX_HOME = home;
    await act();
  } finally {
    restoreCodexHome(before);
  }
}

/** Reads the limits of the Codex home `home` on a board on `clock`, spoils the home, and reads again just before and at 5 minutes. It is the file's first test: the reader of the limits is made once, and ages its kept answer by the `Date.now` of that moment. */
async function assertReadAgainAfterFiveMinutes(home: string, clock: TestClock): Promise<void> {
  const pool = board(clock);
  const kindRead = async () => {
    await read(pool);
    return flowReadsOf(pool.context).limits?.limits.kind;
  };
  await read(pool);
  writeFileSync(join(home, "sessions"), "no folder");
  Object.assign(clock, { now: clock.now + 5 * 60_000 - 1 });
  assert.equal(await kindRead(), "missing");
  Object.assign(clock, { now: clock.now + 1 });
  assert.equal(await kindRead(), "unreadable");
}

/** Run `act` with `Date.now` answering the clock it is given, which the reader of the limits ages its kept answer by. */
async function withDateNow(act: ClockedRead): Promise<void> {
  const real = Date.now;
  const clock = { now: NOW };
  try {
    Date.now = () => clock.now;
    await act(clock);
  } finally {
    Date.now = real;
  }
}

function restoreCodexHome(before: string | undefined): void {
  if (before === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = before;
}

test("an answer a check-in kept over 2 hours ago is not sent", () => {
  const pool = board({ now: NOW });
  keepAnswer(pool.context.settings.stateDir, { ...answerOf(), until: NOW - 3 * HOUR });
  const sent = flowFigures("h", flowReadsOf(pool.context));
  assert.deepEqual(valuesOf(sent, "atomaut_pulls_7d"), []);
});

test("a part that fails costs only itself, and is logged once until it works again", async () => {
  const clock = { now: NOW };
  const pool = board(clock);
  pool.queuedFor(5);
  rmSync(pool.path);
  mkdirSync(join(pool.context.settings.stateDir, "tickets", "retro-events.jsonl"), { recursive: true });
  const lines = await logged(async () => { await read(pool); clock.now += HOUR; await read(pool); });
  assert.deepEqual(lines.filter((line) => line.includes("monitoring:")), []);
  assert.ok(flowReadsOf(pool.context).own?.notes.some((note) => note.startsWith("the record of runs: not read")));
});

/** Asks for the reads of the board of `context` and waits for what that began. */
async function read({ context }: ReturnType<typeof board>): Promise<void> {
  flowReadsOf(context);
  await flowReadsSettled(context);
}

test("the board's own stages come from all of its files: runs, outcomes, waits on files, send-backs and stalls", async () => {
  const pool = board({ now: NOW });
  pool.queuedFor(5);
  writeOwnFiles(pool.context.settings.stateDir);
  await read(pool);
  const { own, deploy } = flowReadsOf(pool.context);
  assert.deepEqual(present(own, "the board's own flow reads").notes.filter((note) => note.includes("not read")), []);
  assert.deepEqual(present(own, "the board's own flow reads").time.flatMap(({ figures }) => figures.map(({ name }) => name)).toSorted((one, two) => one.localeCompare(two)), ["building", "queued", "waiting on files"]);
  assert.deepEqual(present(own, "the board's own flow reads").tallies.filter(({ section }) => section === "sent-back" || section === "warning").map(({ name }) => name).toSorted((one, two) => one.localeCompare(two)), ["review", "stall"]);
  assert.equal(deploy, null);
});

test("a repository of the board's clones is named, so it has 0 sent back", async () => {
  await loadReviewerGate();
  const clone = temporaryDirectory("clone-");
  const made = poolFixture({ now: () => NOW, clones: { shop: clone } });
  const context = newPoolContext(made.store, made.deps({ originRun: async () => ({ status: 0, stdout: "https://github.com/a11ign/shop.git" }) }));
  flowReadsOf(context);
  await flowReadsSettled(context);
  const sent = flowFigures("h", flowReadsOf(context));
  assert.ok(valuesOf(sent, "atomaut_pulls_7d").includes("a11ign/shop sent_back = 0"));
});

test("a deploy time that cannot be read is logged once, asked again, and then kept", async () => {
  const pool = board({ now: NOW });
  const tool = temporaryDirectory("tool-");
  const root = join(tool, "versions", "v1.2.3");
  const ask = () => readDeployOf(pool, root);
  const lines = await logged(ask);
  assert.equal(lines.filter((line) => line.includes("monitoring: the deploy time could not be read")).length, 1);
  assert.deepEqual(await logged(ask), []);
  const said = lines.join("\n");
  assert.doesNotMatch(said, /\n\s+at /);
  mkdirSync(root, { recursive: true });
  symlinkSync(join("versions", "v1.2.3"), join(tool, "current"), "dir");
  await ask();
  assert.equal(flowReadsOf(pool.context, root).deploy?.version, "v1.2.3");
  rmSync(join(tool, "current"));
  assert.deepEqual(await logged(ask), []);
  assert.equal(flowReadsOf(pool.context, root).deploy?.version, "v1.2.3");
});

/** Asks for the reads of the board of `context` with the code at `root`, and waits for what that began. */
async function readDeployOf({ context }: ReturnType<typeof board>, root: string): Promise<void> {
  flowReadsOf(context, root);
  await flowReadsSettled(context);
}

/** Writes an outcome, a wait on files, a send-back and a stall of T-1 under `stateDirectory`. */
function writeOwnFiles(stateDirectory: string): void {
  const file = (name: string, text: string) => writeFileSync(join(stateDirectory, "tickets", name), text);
  const [from, to] = [NOW - HOUR, NOW - HOUR / 2];
  file("outcomes.jsonl", `${JSON.stringify({ v: 1, run: "T-1@1", ticket: "T-1", at: to, model: "opus", effort: "high", repos: ["app"], labels: [], rounds: [{ startedAt: from, endedAt: to, outcome: "ready-pr" }], final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {} })}\n`);
  file("wait-days.json", JSON.stringify({ since: "2026-12-01", days: { "2026-12-27": { waits: { "T-1>T-9": { key: "T-1", on: "T-9", kind: "files", since: from, seen: to, merged: false } } } } }));
  file("send-backs.jsonl", `${JSON.stringify({ url: "https://github.com/a11ign/app/pull/1", kind: "review", at: to, head: "h" })}\n`);
  file("stall-spans.json", JSON.stringify({ since: from, covered: [], open: {}, spans: [{ id: "T-1", label: "start", since: from, until: to }] }));
}

/** A board on `clock` whose record of runs holds a ticket queued for `minutes`, with the Codex reviewer. */
function board(clock: TestClock) {
  const made = poolFixture({ now: () => clock.now, tickets: { reviewer: "atomic" } });
  const context = newPoolContext(made.store, made.deps({}));
  const path = retroEventsPath(context.settings.stateDir);
  const queuedFor = (minutes: number) => {
    const lines = [{ kind: "begun", at: 0 }, { kind: "queued", at: NOW - HOUR, ticket: "T-1", repos: ["app"] }, { kind: "started", at: NOW - HOUR + minutes * 60_000, ticket: "T-1", repos: ["app"] }];
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  };
  const sent = () => valuesOf(flowFigures("h", flowReadsOf(context)), "atomaut_stage_seconds");
  return { context, path, queuedFor, sent };
}

test("Claude's allowance is what the live runs' files say, read again for every send", async () => {
  const pool = board({ now: NOW });
  const directory = ticketDirectory(pool.context.settings, "T-1");
  mkdirSync(directory, { recursive: true });
  pool.context.store.set(queueOf(pool.context.store.get(), ["T-1"]));
  const sent = () => valuesOf(flowFigures("h", flowReadsOf(pool.context)), "atomaut_allowance_used_percent");
  const assertSent = async (used: number) => {
    writeFileSync(join(directory, LIMITS_FILE), statusText({ fiveHour: [used, NOW + HOUR] }));
    utimesSync(join(directory, LIMITS_FILE), NOW / 1000, NOW / 1000);
    await read(pool);
    assert.deepEqual(sent(), [`claude five_hour = ${used}`]);
  };
  await assertSent(12);
  await assertSent(13);
});

test("a file of Claude's that cannot be read any more sends no old figure", async () => {
  const pool = board({ now: NOW });
  const file = join(ticketDirectory(pool.context.settings, "T-1"), LIMITS_FILE);
  mkdirSync(dirname(file), { recursive: true });
  pool.context.store.set(queueOf(pool.context.store.get(), ["T-1"]));
  writeFileSync(file, statusText({ fiveHour: [12, NOW + HOUR] }));
  utimesSync(file, NOW / 1000, NOW / 1000);
  await read(pool);
  assert.equal(flowReadsOf(pool.context).claude?.fiveHour?.usedPercent, 12);
  await flowReadsSettled(pool.context);
  rmSync(file);
  mkdirSync(file);
  const lines = await logged(() => read(pool));
  assert.equal(lines.filter((line) => line.includes("Claude's limits could not be read")).length, 1);
  assert.equal(flowReadsOf(pool.context).claude, null);
});

/** A board whose read of its clone's origin, and so of its stage times, ends only at `end`. The reviewer gate must be loaded, or no origin is asked for. */
function heldBoard() {
  const origin = Promise.withResolvers<Awaited<ReturnType<OriginRun>>>();
  const made = poolFixture({ now: () => NOW, clones: { shop: temporaryDirectory("clone-") } });
  const context = newPoolContext(made.store, made.deps({ originRun: () => origin.promise }));
  return { context, end: () => origin.resolve({ status: 0, stdout: "https://github.com/a11ign/shop.git" }) };
}

test("settling the reads of every board also waits for one begun while it waits", async () => {
  await loadReviewerGate();
  const [first, second] = [heldBoard(), heldBoard()];
  flowReadsOf(first.context);
  let isSettled = false;
  const settled = (async () => { await allFlowReadsSettled(); isSettled = true; })();
  flowReadsOf(second.context);
  first.end();
  await flowReadsSettled(first.context);
  await delay(0);
  const isSettledEarly = isSettled;
  second.end();
  await settled;
  assert.equal(isSettledEarly, false);
});

/** Longer than a fixture takes to remove its folder once a test's body has ended. */
const AFTER_THE_BODY_MS = 200;

/** The folder of the test below, once the read it left under way has written there (HEY-531). */
const late = Promise.withResolvers<string>();

test("a read a test leaves under way writes to the test's folder after its body has ended", async () => {
  await loadReviewerGate();
  const made = poolFixture({ now: () => NOW, clones: { shop: temporaryDirectory("clone-") } });
  let isAsked = false;
  const originRun = async () => {
    isAsked = true;
    await delay(AFTER_THE_BODY_MS);
    mkdirSync(made.settings.stateDir, { recursive: true });
    late.resolve(made.root);
    return { status: 0, stdout: "https://github.com/a11ign/shop.git" };
  };
  flowReadsOf(newPoolContext(made.store, made.deps({ originRun })));
  assert.equal(isAsked, true);
});

test("the fixture removes a test's folder only once the reads the test began have ended", async () => {
  const root = await late.promise;
  const isLeft = existsSync(root);
  rmSync(root, { recursive: true, force: true });
  assert.equal(isLeft, false, `the read wrote ${root} again after it was removed`);
});
