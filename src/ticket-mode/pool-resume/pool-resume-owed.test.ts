// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock, the code host and the restart reads are injected; the pool is driven over fakes and nothing is spawned
import { test } from "node:test";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { herdrName } from "../pool/pool.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { RESTARTS_FILE } from "./pool-resume.ts";
import { RESUME_PROMPT } from "./resume-prompt.ts";
import { owedAfter, isStillOwed } from "./owed-runs.ts";
import type { OwedRuns } from "./owed-runs.types.ts";
import { T0, MIN, PANES, createdWith, liveRuns } from "./pool-resume-fixture.ts";
import type { Run } from "./pool-resume-owed.types.ts";
import type { OwedFile } from "./pool-resume-owed.types.ts";

const FOUR = ["NBF-1", "NBF-2", "NBF-3", "NBF-4"] as const;

/** A wait the board reads for a worker: a pull request outside the host. */
const OUTSIDE = [{ pullRequest: "https://github.com/a11ign/nbl-ui-netbox/pull/7", until: "merged" }];

const UNTIL = new Date(T0 + 60 * MIN).toISOString();

const restartsFile = (run: Run): string => join(run.settings.stateDir, "tickets", RESTARTS_FILE);

const owedKeys = (run: Run): string[] => {
  const file = JSON.parse(readFileSync(restartsFile(run), "utf8")) as OwedFile;
  return Object.keys(file.owed ?? {});
};

/** The tickets whose workspaces `run` opened after its first `before`. */
const startedFor = (run: Run, before: number): string[] => createdWith(run.herdr.calls).slice(before).map((environment) => environment.ATOMAUT_TICKET).toSorted(compareCodeUnits);

const agentStarts = (run: Run): string[] => run.herdr.calls.filter((arguments_) => arguments_[2] === "agent" && arguments_[3] === "start").map((arguments_) => arguments_.join(" "));

async function assertAllFourResumed(note: Record<string, unknown>): Promise<void> {
  const { run, before } = await twoOfFourStartedAgain(note);
  await newInstance(run);
  assert.deepEqual(startedFor(run, before), [...FOUR], "each started again exactly once");
  assert.deepEqual(FOUR.map((key) => run.entry(key).resume?.environment), FOUR.map(() => "restored"));
  assert.deepEqual(owedKeys(run), []);
}

/**
 * Four live runs, a boot that restores every pane without its environment, and an instance that is replaced after it started two of them again: its third `workspace close` never answers.
 * @param note what each run's `working` outcome holds beside its reason
 */
async function twoOfFourStartedAgain(note: Record<string, unknown>) {
  const herdr = { run: (_arguments: string[]): string => "", closes: 0, held: () => {}, holding: false };
  const third = new Promise<void>((resolve) => { herdr.held = resolve; });
  const herdrAsync = (arguments_: string[]): Promise<string> => {
    const closing = herdr.holding && arguments_[2] === "workspace" && arguments_[3] === "close";
    if (closing) herdr.closes += 1;
    // eslint-disable-next-line unicorn/prefer-promise-try, unicorn/prefer-await -- the call must run on a later turn, as the order of the herdr calls in this test expects
    if (!closing || herdr.closes < 3) return Promise.resolve().then(() => herdr.run(arguments_));
    herdr.held();
    return new Promise<string>(() => {});
  };
  const run = await liveRuns(FOUR, { herdrAsync }, (fake) => { herdr.run = fake.run; });
  await says(run, FOUR, { reason: "step 3 of 7", ...note });
  assert.deepEqual(FOUR.map((key) => run.entry(key).working?.waitingOn), FOUR.map(() => note.waitingOn));
  const before = createdWith(run.herdr.calls).length;
  herdr.holding = true;
  run.herdr.restoreWithoutEnvironment();
  boot(run, FOUR);
  void run.advance(30_000);
  await third;
  assert.deepEqual(startedFor(run, before), ["NBF-1", "NBF-2"], "the first instance started two again");
  for (const key of ["NBF-1", "NBF-2"]) run.status.set(herdrName(key), "working");
  return { run, before };
}

/** Each run of `keys` in `run` writes `outcome`, goes idle on it, and a pass reads it: a minute after the fixture's own, or the board would not take it as newer. */
async function says(run: Run, keys: readonly string[], outcome: Record<string, unknown>): Promise<void> {
  await run.advance(MIN);
  for (const key of keys) {
    run.write(key, { kind: "working", ...outcome });
    run.status.set(herdrName(key), "idle");
  }
  await run.advance(30_000);
}

/** The host of `run` boots: a new boot id, and each restored pane of `keys` at `status`, idle unless named. */
function boot(run: Run, keys: readonly string[], status = "idle"): void {
  const { held } = run;
  held.boot = "boot-2";
  for (const key of keys) run.status.set(herdrName(key), status);
}

/** Another instance takes over the queue and the state folder of `run`, and runs its first pass. */
async function newInstance(run: Run): Promise<void> {
  await run.restart({ restartReads: run.reads }).tick();
}

test("HEY-357: a boot, two of four runs started again, a new instance: all four are resumed", async () => {
  await assertAllFourResumed({});
});

test("HEY-357: the same with a background wait inside its `until`: all four are resumed", async () => {
  await assertAllFourResumed({ waitingOn: "the build shell", until: UNTIL });
});

/** One live run waiting on a pull request inside its `until`. */
async function waitingOutside(): Promise<Run> {
  const run = await liveRuns(["NBF-1"]);
  await says(run, ["NBF-1"], { reason: "waiting on the pull request", waitingOn: OUTSIDE, until: UNTIL });
  assert.equal(run.entry("NBF-1").working?.waits?.length, 1);
  return run;
}

test("HEY-357: after a boot a wait outside the host stays: no prompt from that instance or the next, and the note is unchanged", async () => {
  const run = await waitingOutside();
  const note = run.entry("NBF-1").working;
  boot(run, ["NBF-1"]);
  await run.advance(30_000);
  await newInstance(run);
  assert.deepEqual(run.resumes(PANES["NBF-1"]), []);
  assert.deepEqual([run.entry("NBF-1").working?.waits, run.entry("NBF-1").working?.until], [note?.waits, note?.until]);
  assert.deepEqual(owedKeys(run), []);
});

test("HEY-357: a run waiting outside the host whose pane lost its environment is started again, its prompt naming the wait and its note keeping it", async () => {
  const run = await waitingOutside();
  const before = createdWith(run.herdr.calls).length;
  run.herdr.restoreWithoutEnvironment();
  boot(run, ["NBF-1"]);
  await run.advance(30_000);
  assert.deepEqual(startedFor(run, before), ["NBF-1"]);
  assert.match(agentStarts(run).at(-1)!, /You declared a wait on: .*pull\/7/);
  assert.deepEqual([run.entry("NBF-1").working?.waits?.length, run.entry("NBF-1").working?.until], [1, Date.parse(UNTIL)]);
});

/** One live run waiting on its own shell inside its `until`, its pane's environment intact. */
async function waitingOnShell(): Promise<Run> {
  const run = await liveRuns(["NBF-1"]);
  await says(run, ["NBF-1"], { reason: "building", waitingOn: "the build shell", until: UNTIL });
  assert.equal(run.entry("NBF-1").working?.waitingOn, "the build shell");
  return run;
}

test("HEY-357: a run herdr cannot read in the boot's pass is resumed in a later one, though its background wait is inside `until`", async () => {
  const run = await waitingOnShell();
  boot(run, ["NBF-1"], "unknown");
  await run.advance(30_000);
  assert.deepEqual(run.resumes(PANES["NBF-1"]), []);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.equal(run.resumes(PANES["NBF-1"]).length, 1);
  assert.deepEqual(owedKeys(run), []);
});

test("HEY-357: a resume prompt herdr refuses after a boot is tried again after a minute, not before", async () => {
  const run = await waitingOnShell();
  run.refusing.reason = "agent is busy";
  boot(run, ["NBF-1"]);
  await run.advance(30_000);
  await run.advance(30_000);
  assert.equal(run.refusing.tried, 1);
  await run.advance(31_000);
  assert.equal(run.refusing.tried, 2);
  run.refusing.reason = null;
  await run.advance(61_000);
  assert.equal(run.resumes(PANES["NBF-1"]).length, 1);
  assert.deepEqual(owedKeys(run), []);
});

test("HEY-357: a run already resumed whose key is still in the file is not prompted twice", async () => {
  const run = await waitingOnShell();
  boot(run, ["NBF-1"]);
  await run.advance(30_000);
  const record = JSON.parse(readFileSync(restartsFile(run), "utf8")) as object;
  writeFileSync(restartsFile(run), JSON.stringify({ ...record, owed: { "NBF-1": { restart: "boot", at: run.entry("NBF-1").resume!.at } } }));
  await newInstance(run);
  assert.deepEqual(run.resumes(PANES["NBF-1"]).map((text) => text.startsWith(RESUME_PROMPT)), [true]);
  assert.deepEqual(owedKeys(run), []);
});

test("HEY-357: an instance restart with nothing owed still leaves a waiting run alone", async () => {
  const run = await waitingOnShell();
  run.status.set(herdrName("NBF-1"), "idle");
  await newInstance(run);
  assert.deepEqual(run.resumes(PANES["NBF-1"]), []);
  assert.equal(existsSync(restartsFile(run)), true);
});

test("HEY-357: a herdr start adds its runs to what a boot owes, which stays owed for the boot, and a later run of a ticket is owed nothing", async () => {
  const run = await liveRuns(["NBF-1", "NBF-2"]);
  const { entries } = run.store.get();
  const owed = owedAfter({ "NBF-1": { restart: "boot" as const, at: T0 } }, { restart: "herdr", entries, at: T0 + MIN });
  const expected: OwedRuns = { "NBF-1": { restart: "boot", at: T0 + MIN }, "NBF-2": { restart: "herdr", at: T0 + MIN } };
  assert.deepEqual(owed, expected);
  assert.equal(owedAfter(owed, { restart: "instance", entries, at: T0 + 2 * MIN }), owed);
  assert.equal(isStillOwed(run.entry("NBF-1"), owed["NBF-1"]), true);
  assert.equal(isStillOwed({ ...run.entry("NBF-1"), startedAt: T0 + 2 * MIN }, owed["NBF-1"]), false);
});

test("HEY-357: a run with no outcome file whose boot prompt herdr refused is not ended or replaced while the retry waits", async () => {
  const run = await waitingOnShell();
  rmSync(join(ticketDirectory(run.settings, "NBF-1"), "outcome.json"));
  run.refusing.reason = "agent is busy";
  boot(run, ["NBF-1"]);
  await run.advance(30_000);
  await run.advance(30_000);
  const { phase, freshAgent, pane } = run.entry("NBF-1");
  assert.deepEqual([phase, freshAgent, pane], ["running", undefined, PANES["NBF-1"]]);
});

test("HEY-357: after a boot an environment that cannot be read yet keeps a waiting run owed, and it is started again once the read shows the loss", async () => {
  const pane = { unread: false, env: (_pane: string): Record<string, string> | null => null };
  const run = await liveRuns(["NBF-1"], { paneEnv: (id) => (pane.unread ? null : pane.env(id)) });
  pane.env = (id) => run.herdr.envs.get(id) ?? null;
  await says(run, ["NBF-1"], { reason: "waiting on the pull request", waitingOn: OUTSIDE, until: UNTIL });
  const before = createdWith(run.herdr.calls).length;
  run.herdr.restoreWithoutEnvironment();
  pane.unread = true;
  boot(run, ["NBF-1"]);
  await run.advance(30_000);
  assert.deepEqual(owedKeys(run), ["NBF-1"]);
  pane.unread = false;
  await run.advance(30_000);
  assert.deepEqual(startedFor(run, before), ["NBF-1"]);
});

test("HEY-357: a herdr start that cannot be read in the boot's pass is no herdr restart later, so a wait outside the host stays", async () => {
  const run = await waitingOutside();
  run.held.herdr = null as unknown as string;
  boot(run, ["NBF-1"]);
  await run.advance(30_000);
  run.held.herdr = "2";
  await run.advance(30_000);
  assert.deepEqual(run.resumes(PANES["NBF-1"]), []);
});

test("HEY-357: an owed run that wrote an outcome file since the boot is not told of the restart", async () => {
  const run = await waitingOnShell();
  boot(run, ["NBF-1"], "unknown");
  await run.advance(30_000);
  assert.deepEqual([run.entry("NBF-1").phase, owedKeys(run)], ["running", ["NBF-1"]]);
  run.write("NBF-1", { kind: "working", reason: "a new build", waitingOn: "a new shell", until: UNTIL });
  const later = new Date(run.now() + 1_000);
  utimesSync(join(ticketDirectory(run.settings, "NBF-1"), "outcome.json"), later, later);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.deepEqual(run.resumes(PANES["NBF-1"]), []);
  assert.deepEqual(owedKeys(run), []);
});

test("HEY-357: an owed run that wrote since the boot and lost its environment is still started again with it", async () => {
  const run = await waitingOnShell();
  const before = createdWith(run.herdr.calls).length;
  run.herdr.restoreWithoutEnvironment();
  boot(run, ["NBF-1"], "unknown");
  await run.advance(30_000);
  run.write("NBF-1", { kind: "working", reason: "a new build", waitingOn: "a new shell", until: UNTIL });
  const later = new Date(run.now() + 1_000);
  utimesSync(join(ticketDirectory(run.settings, "NBF-1"), "outcome.json"), later, later);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.deepEqual(startedFor(run, before), ["NBF-1"]);
});
