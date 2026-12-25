// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the code host, the reviewer, the paperwork read and the clock are all injected fakes; nothing is spawned
/** HEY-415: a run that waits is told what paperwork holds back its pull request. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { loadSignals } from "../board-signals/store.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolDependencies as PoolDependencies } from "../pool/pool-seams.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { syncReviewBlocks, UNMENDED_MS } from "../review-blocks/sweep.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { PaperworkAnswer } from "./command-read.types.ts";
import { toldPath } from "./told.ts";
import type { RestoreStderr, Work } from "./waiting-note.types.ts";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const MIN = 60_000;
const T0 = Date.UTC(2026, 9, 27, 10, 0, 0);
const HEAD = "a".repeat(40);
const NEXT_HEAD = "b".repeat(40);
const LINE = "Outside-Region: src/a.ts — <reason>";
const SECOND_LINE = "Tests-removed: 1 -- <why>";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("a waiting run gets the note once, on one line, and its wait stands", async () => {
  const run = await waitingRun();
  const waits = run.entry().working?.waits;
  await run.passes(5);
  const [note, ...more] = run.prompts();
  assert.deepEqual(more, []);
  assert.ok(note.includes(`${run.url} is missing 1 piece of paperwork:`) && note.includes(LINE), note);
  assert.ok(note.includes(`\`atomaut ticket:paperwork ${run.url}\``) && note.includes("Your wait is kept"), note);
  assert.ok(!note.includes("\n"), note);
  assert.deepEqual(run.entry().working?.waits, waits);
  assert.equal(run.entry().phase, "running");
});

test("a working session is not typed into, and gets the note when it is next idle", async () => {
  const run = await waitingRun();
  run.status.set(NAME, "working");
  await run.passes(3);
  assert.deepEqual(run.prompts(), []);
  run.status.set(NAME, "idle");
  await run.passes(2);
  assert.equal(run.prompts().length, 1);
});

test("a session that goes to work while its pull request is read is not typed into", async () => {
  const run = await waitingRun();
  const read = run.host.readReviewState;
  await run.sweep();
  run.host.readReviewState = async (url) => {
    run.status.set(NAME, "working");
    return read(url);
  };
  await run.pass({ swept: false });
  assert.deepEqual(run.prompts(), []);
  run.host.readReviewState = read;
  run.status.set(NAME, "idle");
  await run.passes(2);
  assert.equal(run.prompts().length, 1);
});

test("the same gap at the same head is not sent twice: a newer note, a restart, and a gap mended that comes back", async () => {
  const run = await waitingRun();
  await run.passes(3);
  await run.park("still waits");
  await run.passes(3);
  run.restart();
  await run.passes(3);
  const { body } = run.pull;
  run.pull.body = "Outside-Region: src/a.ts — the check needs it";
  await run.passes(3);
  run.pull.body = body;
  await run.passes(3);
  assert.equal(run.prompts().length, 1);
});

test("a new gap is sent, and so is the same gap at a new head", async () => {
  const run = await waitingRun();
  await run.passes(3);
  run.gaps.push(SECOND_LINE);
  run.pull.body = "edited";
  await run.passes(3);
  assert.equal(run.prompts().length, 2);
  assert.ok(run.prompts()[1].includes(SECOND_LINE), run.prompts()[1]);
  run.pull.head = NEXT_HEAD;
  await run.passes(3);
  assert.equal(run.prompts().length, 3);
});

test("a description mended while the session works, before any sweep reads it again, is not told", async () => {
  const run = await waitingRun();
  run.status.set(NAME, "working");
  await run.passes(2);
  run.pull.body = "Outside-Region: src/a.ts — the check needs it";
  run.status.set(NAME, "idle");
  await run.pass({ swept: false });
  assert.deepEqual(run.prompts(), []);
  run.pull.body = "broken again, another way";
  run.gaps.push(SECOND_LINE);
  await run.passes(2);
  assert.equal(run.prompts().length, 1, "POSITIVE CONTROL: a gap that stands is told");
});

test("a refused prompt is sent again on the next read, and is then sent once", async () => {
  const run = await waitingRun();
  run.refusal.on = true;
  await run.passes(3);
  assert.ok(run.refusal.attempts >= 2, "offered on each read");
  run.refusal.on = false;
  await run.passes(3);
  assert.equal(run.prompts().length, 1);
});

test("a merged pull request is not told, though its hold still stands", () => assertNotToldWhile("merged"));

test("a closed pull request is not told, though its hold still stands", () => assertNotToldWhile("closed"));

test("a review round's pull request that the run did not open is told too", async () => {
  const run = await waitingRun();
  run.reviewRoundOnly();
  await run.passes(3);
  assert.equal(run.prompts().length, 1);
});

test("a set given in a finished run's round is not sent again when that round's run waits", async () => {
  const run = await waitingRun({ parked: false });
  await run.round();
  assert.ok(run.brief().includes(LINE), run.brief());
  await run.park("waits for CI");
  await run.passes(5);
  assert.deepEqual(run.prompts(), []);
  run.gaps.push(SECOND_LINE);
  run.pull.body = "edited";
  await run.passes(3);
  assert.equal(run.prompts().length, 1, "POSITIVE CONTROL: a new set is told");
});

test("a set told while the run waits starts no round when it finishes", async () => {
  const run = await waitingRun();
  await run.passes(3);
  assert.equal(run.prompts().length, 1);
  await run.round();
  assert.equal(run.entry().rounds, undefined);
});

test("a read that sends the worker a trouble prompt leaves the note for a later read", async () => {
  const run = await waitingRun();
  run.pull.feedback = { failing: ["ts"], failures: [{ name: "ts", detailsUrl: null }] };
  await run.pass();
  assert.equal(run.sent().length, 1);
  assert.deepEqual(run.prompts(), []);
  await run.pass();
  assert.equal(run.prompts().length, 1);
});

test("gaps on two pull requests are one prompt, and the command is left for the worker to fill in", async () => {
  const run = await waitingRun();
  const other = run.openAnother();
  await run.passes(3);
  const [note, ...more] = run.prompts();
  assert.deepEqual(more, []);
  assert.ok(note.includes(run.url) && note.includes(other) && note.includes("`atomaut ticket:paperwork <url>`"), note);
});

test("a record of what was told that cannot be read sends no note, and one that cannot be written stops no round", async () => {
  const waiting = await waitingRun();
  mkdirSync(toldPath(waiting.settings.stateDir), { recursive: true });
  await waiting.passes(3);
  assert.deepEqual(waiting.prompts(), []);
  rmdirSync(toldPath(waiting.settings.stateDir));
  await waiting.passes(2);
  assert.equal(waiting.prompts().length, 1, "POSITIVE CONTROL: told once the record reads");
  const finished = await waitingRun({ parked: false });
  mkdirSync(toldPath(finished.settings.stateDir), { recursive: true });
  await finished.round();
  assert.ok(finished.brief().includes(LINE), finished.brief());
});

test("an accepted note starts the hour the block may stand over again", async () => {
  const run = await waitingRun();
  run.status.set(NAME, "working");
  await run.passes(2);
  run.status.set(NAME, "idle");
  await run.pass({ ms: UNMENDED_MS });
  assert.equal(run.prompts().length, 1);
  assert.deepEqual(run.signals(), [], "the block is over an hour old, and the worker was only now told");
  await run.pass({ ms: UNMENDED_MS - MIN });
  assert.deepEqual(run.signals(), []);
  await run.pass();
  assert.deepEqual(run.signals().map(({ target }) => target), [run.url], "POSITIVE CONTROL: an item an hour after the note");
});

test("the log says which pull request the run was told of, at level info, and not what is missing", async () => {
  const run = await waitingRun();
  const said = await stderrOf(() => run.passes(3));
  const told = said.split("\n").filter((line) => line.includes("was told what paperwork"));
  assert.equal(told.length, 1, said);
  assert.ok(told[0].endsWith(`NBF-1 was told what paperwork holds back ${pullLabel(run.url)} level=info`), told[0]);
});

test("a record that reads but cannot be written sends no note, and says so", async () => {
  const waiting = await waitingRun();
  mkdirSync(`${toldPath(waiting.settings.stateDir)}.tmp`, { recursive: true });
  const said = await stderrOf(() => waiting.passes(3));
  assert.deepEqual(waiting.prompts(), []);
  assert.ok(said.includes(`the record of the paperwork told could not be written under ${waiting.settings.stateDir}`), said);
  rmdirSync(`${toldPath(waiting.settings.stateDir)}.tmp`);
  await waiting.passes(2);
  assert.equal(waiting.prompts().length, 1, "POSITIVE CONTROL: told once the record can be written");
});

test("a record that reads but cannot be written stops no round, and says so", async () => {
  const finished = await waitingRun({ parked: false });
  mkdirSync(`${toldPath(finished.settings.stateDir)}.tmp`, { recursive: true });
  const round = await stderrOf(finished.round);
  assert.ok(finished.brief().includes(LINE), finished.brief());
  assert.ok(round.includes(`${finished.url}: the paperwork asked of its worker could not be recorded`), round);
});

/** What `work` wrote to standard error, which is where the board logs. */
async function stderrOf(work: Work): Promise<string> {
  const said: string[] = [];
  const restore = captureStderr(said);
  try {
    await work();
    return said.join("");
  } finally {
    restore();
  }
}

/** Sends what is written to standard error into `said`; the result puts the writer back. */
function captureStderr(said: string[]): RestoreStderr {
  const { write } = process.stderr;
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof write;
  return () => { process.stderr.write = write; };
}

/** A hold recorded while the worker works is not told while the pull request is `state`, and is told once it reads open. */
async function assertNotToldWhile(state: "merged" | "closed"): Promise<void> {
  const run = await waitingRun();
  run.status.set(NAME, "working");
  await run.passes(2);
  run.pull.state = state;
  run.status.set(NAME, "idle");
  await run.pass({ swept: false });
  assert.deepEqual(run.prompts(), []);
  run.pull.state = "open";
  await run.pass({ swept: false });
  assert.equal(run.prompts().length, 1, "POSITIVE CONTROL: the same hold is told while open");
}

/** NBF-1 running, its pull request held for paperwork while the body lacks `Outside-Region:`, and, with `parked`, its worker idle on a wait for a CI run. */
async function waitingRun({ parked = true } = {}) {
  await loadReviewerGate();
  let clock = T0;
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull("a11ign/nbl-ui-netbox", 1, { head: HEAD, settled: true, trust: "inside" });
  const pull = host.pullAt(url)!;
  const gaps = [LINE];
  const paperwork = async (address: string): Promise<PaperworkAnswer> => {
    const body = String((await host.readReviewState(address))!.view.body ?? "");
    const misses = body.includes("Outside-Region:") ? [] : gaps.map((add) => ({ kind: "region" as const, what: "a line is missing", add }));
    return { head: host.pullAt(address)!.head, misses, unchecked: [] };
  };
  const made = poolFixture({ now: () => clock, tickets: { reviewer: "atomic", drafts: false } });
  const refusal = { on: false, attempts: 0 };
  const herdrAsync: PoolDependencies["herdrAsync"] = async (commandArguments) => {
    if (refusal.on && commandArguments.includes("prompt")) {
      refusal.attempts += 1;
      throw new Error("herdr refused the prompt");
    }
    return made.herdr.run(commandArguments);
  };
  const dependencies = { codeHost: host, reviewer: createFakeReviewer(), paperwork, herdrAsync };
  await dependencies.reviewer.load();
  let pool = made.restart(dependencies);
  const restart = () => { pool = made.restart(dependencies); };
  const start = async () => {
    await pool.tick();
    made.status.set(NAME, "working");
    await pool.tick();
  };
  if (parked) await start();
  const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  const park = async (reason: string) => {
    writeFileSync(file, JSON.stringify({ kind: "working", reason, waitingOn: [{ ciRun: "a11ign/nbl-ui-netbox#1" }], until: "2026-10-28T10:00:00Z" }));
    utimesSync(file, new Date(clock), new Date(clock));
    made.status.set(NAME, "idle");
    await pool.tick();
    await flush();
  };
  const opened = [{ repo: "nbl-ui-netbox", url }];
  const open = () => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, opened: [...opened] })) });
  open();
  const openAnother = () => {
    const another = host.seedPull("a11ign/nbl-ui-netbox", 2, { head: NEXT_HEAD, settled: true, trust: "inside" }).url;
    opened.push({ repo: "nbl-ui-netbox", url: another });
    open();
    return another;
  };
  const reviewRoundOnly = () => made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, opened: undefined, review: [{ repo: "nbl-ui-netbox", url }] })) });
  const sweep = () => pool.reviewNewHeads();
  const pass = async ({ swept = true, ms = MIN } = {}) => {
    clock += ms;
    if (swept) await sweep();
    await pool.tick();
    await flush();
    await flush();
  };
  const passes = async (count: number) => { for (let i = 0; i < count; i += 1) await pass(); };
  const round = async () => {
    const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
    made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, phase: "finished" as const, finishedAt: clock, outcome, pullStates: { [url]: "open" as const } })) });
    await sweep();
    clock += 5 * MIN;
    await pool.watchFeedback();
    await pool.tick();
    await flush();
    await start();
  };
  const brief = () => readFileSync(join(ticketDirectory(made.settings, "NBF-1"), BRIEF_FILE), "utf8");
  const signals = () => {
    syncReviewBlocks(newPoolContext(made.store, made.deps(dependencies)));
    return loadSignals(made.settings.stateDir);
  };
  if (parked) await park("waits for CI");
  const sent = () => made.herdr.calls.filter((commandArguments) => commandArguments.includes("prompt") && commandArguments.includes(PANE)).map((commandArguments) => String(commandArguments.at(-1)));
  const prompts = () => sent().filter((text) => text.includes("paperwork"));
  return { ...made, host, url, pull, gaps, refusal, restart, park, sweep, pass, passes, sent, prompts, openAnother, reviewRoundOnly, signals, round, brief, entry: () => made.entry("NBF-1") };
}
