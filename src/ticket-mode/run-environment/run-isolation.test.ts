import { test } from "node:test";
import { existsSync, mkdirSync, readdirSync, rmdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { LEGACY_REMOVALS_PER_PASS, MAX_REMOVALS_PER_PASS, REMOVING_PREFIX, makeRunTemporary, runTemporaryDirectory, runTemporaryName, SWEEP_GRACE_MS, sweepRunTemporary, withRunTemporaryMade } from "./run-isolation.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { runEnvironmentOf } from "./run-environment.ts";
import { LEGACY_MIN_AGE_MS, newLegacySweepState } from "./legacy-temporary.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Backlog, WatchedStep, SweepContextOptions } from "./run-isolation.types.ts";
import assert from "node:assert/strict";

const T0 = Date.UTC(2026, 9, 25, 15, 0, 0);
const INTERRUPTED = "⎿  Interrupted · What should Claude do instead?\n\n> ";

/**
 * The `--env` pairs of each `workspace create`, in order.
 * @param calls the herdr calls made, each as its arguments
 */
const createdWith = (calls: readonly string[][]) => calls.filter((commandArguments) => commandArguments.includes("workspace") && commandArguments.includes("create"))
  .map((commandArguments) => Object.fromEntries(commandArguments.flatMap((argument, at) => (commandArguments[at - 1] === "--env" ? [[argument.slice(0, argument.indexOf("=")), argument.slice(argument.indexOf("=") + 1)]] : []))));

test("A11-279: a run's private TMPDIR is named by its id alone under the base, run-t- first, and an id cannot name a path outside the base", async () => {
  assert.equal(runTemporaryName("A11-279"), "run-t-A11-279");
  assert.equal(runTemporaryDirectory("/base", "A11-279"), "/base/run-t-A11-279");
  assert.equal(runTemporaryName("../../etc"), "run-t-.._.._etc", "slashes are replaced");
  assert.equal(runTemporaryDirectory("/base", "../../etc"), "/base/run-t-.._.._etc");
  assert.equal(runTemporaryName("a b\0c"), "run-t-a_b_c");
});

test("A11-279: runEnvOf carries TMPDIR under the base for a ticket's run and for a batch's run, and none when the pool gives runs no base", async () => {
  const entry = { ticket: { key: "A11-1", branch: "a11-1" } } as Pick<Entry, "batch" | "ticket">;
  assert.deepEqual(runEnvironmentOf({ hostFile: "/h.json", runTmpBase: "/base" }, entry), { ATOMAUT_TICKET: "A11-1", ATOMAUT_TICKET_BRANCH: "a11-1", ATOMAUT_TICKET_HOST: "/h.json", TMPDIR: "/base/run-t-A11-1", NODE_COMPILE_CACHE: "/base/run-t-A11-1/node-compile-cache" });
  assert.deepEqual(runEnvironmentOf({ hostFile: undefined, runTmpBase: "/base" }, { ...entry, batch: "b-1" }), { TMPDIR: "/base/run-t-b-1", NODE_COMPILE_CACHE: "/base/run-t-b-1/node-compile-cache" });
  assert.equal("TMPDIR" in runEnvironmentOf({ hostFile: "/h.json" }, entry), false);
  assert.equal("A11Y_PRIVATE_TMP_RUN" in runEnvironmentOf({ hostFile: "/h.json", runTmpBase: "/base" }, entry), false, "the pane gets no test-run marker, so step 1's guard still applies only under rstest");
});

test("A11-279: makeRunTmp makes the directory, and names why it could not", async () => {
  const base = temporaryDirectory("run-isolation-");
  assert.equal(makeRunTemporary(base, runTemporaryDirectory(base, "A11-1")), null);
  assert.ok(existsSync(runTemporaryDirectory(base, "A11-1")));
  assert.equal(makeRunTemporary(base, runTemporaryDirectory(base, "A11-1")), null, "an existing directory is fine");
  assert.match(makeRunTemporary(base, join(base, "elsewhere")) ?? "", /not a run root/, "a path outside run-* under the base is refused");
  writeFileSync(join(base, "a-file"), "");
  const under = join(base, "a-file");
  assert.match(makeRunTemporary(under, runTemporaryDirectory(under, "A11-1")) ?? "", /ENOTDIR/);
});

/**
 * A pool over a base with `keys` started and seen working, on a clock a test moves, and herdr's restart as `restartReads` says.
 * Two runs open side by side, so herdr may be asked for them in either order.
 * @param keys the keys of the runs, each started and seen working
 * @param base the directory the runs' private TMPDIRs live under, when the pool has one
 */
async function liveRuns(keys: readonly string[], base: string | undefined) {
  let clock = T0;
  const held = { herdr: "1" };
  const made = poolFixture({ keys, max: 3, now: () => clock, restartReads: { bootId: () => "boot-1", herdrStart: () => held.herdr }, ...(base === undefined ? {} : { privateTmpBase: base }) });
  await made.pool.tick();
  for (const key of keys) made.status.set(herdrName(key), "working");
  await made.pool.tick();
  const advance = async (ms: number) => { clock += ms; await made.pool.tick(); await new Promise<void>((resolve) => { setImmediate(resolve); }); };
  return { ...made, held, advance, now: () => clock };
}

test("A11-279: start() makes the run's directory and opens its workspace with TMPDIR naming it, for each run, and a pool without a base opens none", async () => {
  const base = temporaryDirectory("run-isolation-");
  const run = await liveRuns(["NBF-1", "NBF-2"], base);
  assert.deepEqual(createdWith(run.herdr.calls).map((environment) => environment.TMPDIR).toSorted(compareCodeUnits), [join(base, "run-t-NBF-1"), join(base, "run-t-NBF-2")]);
  assert.deepEqual(readdirSync(base).toSorted(compareCodeUnits), ["run-t-NBF-1", "run-t-NBF-2"]);
  assert.deepEqual(createdWith(run.herdr.calls).map((environment) => environment.TMPDIR).toSorted(compareCodeUnits), [runEnvironmentOf({ hostFile: "/work/.agent-org/host.json", runTmpBase: base }, run.entry("NBF-1")).TMPDIR, runEnvironmentOf({ hostFile: "/work/.agent-org/host.json", runTmpBase: base }, run.entry("NBF-2")).TMPDIR]);
  const bare = await liveRuns(["NBF-1"], undefined);
  assert.deepEqual(createdWith(bare.herdr.calls).map((environment) => "TMPDIR" in environment), [false]);
});

test("A11-279: a directory that cannot be made starts the run without a TMPDIR rather than refusing it, and the run is the board's to see", async () => {
  const base = temporaryDirectory("run-isolation-");
  writeFileSync(join(base, "a-file"), "");
  const run = await liveRuns(["NBF-1"], join(base, "a-file"));
  assert.deepEqual(createdWith(run.herdr.calls).map((environment) => ["TMPDIR" in environment, "NODE_COMPILE_CACHE" in environment, environment.ATOMAUT_TICKET]), [[false, false, "NBF-1"]]);
  assert.equal(run.entry("NBF-1").phase, "running");
});

test("A11-279: herdr restores both panes without their environment: each run is started again with the TMPDIR it started with, and the directory is still there", async () => {
  const base = temporaryDirectory("run-isolation-");
  const run = await liveRuns(["NBF-1", "NBF-2"], base);
  const before = createdWith(run.herdr.calls).length;
  run.held.herdr = "2";
  run.herdr.restoreWithoutEnvironment();
  for (const key of ["NBF-1", "NBF-2"] as const) {
    run.status.set(herdrName(key), "idle");
    run.herdr.screens.set(run.entry(key).pane ?? "", INTERRUPTED);
  }
  await run.advance(30_000);
  for (const key of ["NBF-1", "NBF-2"] as const) {
    assert.equal(run.herdr.envs.get(run.entry(key).pane ?? "")?.TMPDIR, join(base, `run-t-${key}`), `${key}: TMPDIR inside the restored pane`);
    assert.equal(run.herdr.envs.get(run.entry(key).pane ?? "")?.ATOMAUT_TICKET, key);
  }
  assert.equal(createdWith(run.herdr.calls).length - before, 2);
  assert.deepEqual(readdirSync(base).toSorted(compareCodeUnits), ["run-t-NBF-1", "run-t-NBF-2"], "no second directory for the restored run, and the first is not swept from under it");
});

test("A11-279: a pane that has the ticket's variables and no TMPDIR (a run started before runs had one) is not started again", async () => {
  const base = temporaryDirectory("run-isolation-");
  const run = await liveRuns(["NBF-1"], base);
  const before = createdWith(run.herdr.calls).length;
  const pane = run.entry("NBF-1").pane ?? "";
  const older = withoutKeys(run.herdr.envs.get(pane) ?? {}, "TMPDIR", "NODE_COMPILE_CACHE");
  run.herdr.envs.set(pane, older);
  run.held.herdr = "2";
  run.status.set(herdrName("NBF-1"), "idle");
  run.herdr.screens.set(pane, INTERRUPTED);
  await run.advance(30_000);
  assert.equal(createdWith(run.herdr.calls).length, before);
  assert.equal(run.entry("NBF-1").pane, pane);
});

test("A11-279: a finished run's directory is removed on the tick that sees its workspace closed, and a parked or live run's is kept", async () => {
  const base = temporaryDirectory("run-isolation-");
  const run = await liveRuns(["NBF-1", "NBF-2", "NBF-3"], base);
  for (const key of ["NBF-1", "NBF-2", "NBF-3"]) writeFileSync(join(runTemporaryDirectory(base, key), "scratch.txt"), "left by a test");
  const cache = run.herdr.envs.get(run.entry("NBF-1").pane ?? "")?.NODE_COMPILE_CACHE ?? "";
  assert.equal(cache, join(runTemporaryDirectory(base, "NBF-1"), "node-compile-cache"));
  mkdirSync(join(cache, "v24.21.0-x64-964aae3f-1000"), { recursive: true });
  writeFileSync(join(cache, "v24.21.0-x64-964aae3f-1000", "entry"), "code");
  const old = new Date(run.now() - SWEEP_GRACE_MS - 1);
  for (const key of ["NBF-1", "NBF-2", "NBF-3"]) utimesSync(runTemporaryDirectory(base, key), old, old);
  await run.advance(30_000);
  writeFileSync(join(ticketDirectory(run.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "checked", reason: "nothing to change" }));
  writeFileSync(join(ticketDirectory(run.settings, "NBF-2"), "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "a question", escalation: "outward" }));
  run.status.set(herdrName("NBF-1"), "idle");
  run.status.set(herdrName("NBF-2"), "idle");
  await run.advance(30_000);
  assert.deepEqual([run.entry("NBF-1").phase, run.entry("NBF-1").workspace], ["finished", undefined]);
  assert.notEqual(run.entry("NBF-2").workspace, undefined, "parked: its agent is still open");
  await run.advance(30_000);
  assert.ok(existsSync(runTemporaryDirectory(base, "NBF-1")), "inside the grace of the last pass that held it, the ended run's directory is left");
  await run.advance(SWEEP_GRACE_MS);
  assert.deepEqual(readdirSync(base).toSorted(compareCodeUnits), ["run-t-NBF-2", "run-t-NBF-3"], "only the concluded run's directory, scratch file and all, is gone");
});

/** The answer of a herdr that cannot be asked: its command exits 1. */
const herdrRefusing = (): string => {
  throw new Error("herdr exited 1");
};

/**
 * The `workspace list` answer of a herdr that lists `labels`.
 * @param labels the workspace labels herdr lists
 */
const herdrListing = (labels: readonly string[]) => (commandArguments: string[]): string => {
  return commandArguments.includes("list") ? JSON.stringify({ result: { workspaces: labels.map((label) => ({ label, workspace_id: `w-${label}`, agent_status: "idle" })) } }) : "{}";
};

/**
 * A pool context that holds only what the sweep reads: the base, the clock, the queue's entries and the workspaces herdr lists in the board's session (none unless a test names them).
 * @param base the directory the runs' private TMPDIRs live under, or none
 * @param entries the queue's entries
 * @param options the clock and the workspace labels herdr lists in the board's session
 * @param options.now the clock
 * @param options.listed the workspace labels herdr lists in the board's session
 * @param options.refused whether herdr refuses to list them
 * @param options.legacyRoot the `/tmp` stand-in the sweep is given, or none
 */
const sweepContext = (base: string | undefined, entries: readonly Partial<Entry>[], { now, listed = [], refused = false, legacyRoot }: SweepContextOptions): PoolContext => {
  const dependencies = legacyRoot === undefined ? {} : { legacyTmp: { root: legacyRoot, procRoot: temporaryDirectory("run-isolation-proc-") } };
  const herdr = refused ? herdrRefusing : herdrListing(listed);
  return ({ runTmpBase: base, now: () => now, store: { get: () => ({ entries }) }, herdr, herdrCall: async (commandArguments: string[]) => herdr(commandArguments), settings: { herdrSession: "tickets" }, deps: dependencies, legacySweep: newLegacySweepState() }) as unknown as PoolContext;
};
const ended = (key: string): Partial<Entry> => ({ ticket: { key } as Entry["ticket"], phase: "finished" });

test("A11-279: the sweep leaves a directory modified inside the grace, a name that is not run-t-, a symlink's target, and everything when the pool has no base", async () => {
  const base = temporaryDirectory("run-isolation-");
  const elsewhere = temporaryDirectory("run-isolation-target-");
  writeFileSync(join(elsewhere, "keep.txt"), "not a run's");
  mkdirSync(join(base, "run-t-NEW"));
  mkdirSync(join(base, "run-t-OLD"));
  mkdirSync(join(base, "run-20261025T150000Z-1-abc"));
  mkdirSync(join(base, "other"));
  symlinkSync(elsewhere, join(base, "run-t-OLD", "link"));
  const now = Date.now();
  utimesSync(join(base, "run-t-OLD"), new Date(now - SWEEP_GRACE_MS - 1000), new Date(now - SWEEP_GRACE_MS - 1000));
  await sweepRunTemporary(sweepContext(undefined, [], { now }));
  assert.deepEqual(readdirSync(base).toSorted(compareCodeUnits), ["other", "run-20261025T150000Z-1-abc", "run-t-NEW", "run-t-OLD"], "no base: nothing is swept");
  await sweepRunTemporary(sweepContext(base, [], { now }));
  assert.deepEqual(readdirSync(base).toSorted(compareCodeUnits), ["other", "run-20261025T150000Z-1-abc", "run-t-NEW"], "the old run's directory goes; the new one, a test run's root and another name stay");
  assert.deepEqual(readdirSync(elsewhere), ["keep.txt"], "the symlink is removed as itself, never followed");
});

test("A11-279: the sweep removes one entry per call and at most MAX_REMOVALS_PER_PASS a pass, and finishes over passes", async () => {
  const base = temporaryDirectory("run-isolation-");
  const directory = runTemporaryDirectory(base, "A11-1");
  mkdirSync(join(directory, "nested"), { recursive: true });
  const files = MAX_REMOVALS_PER_PASS + 100;
  for (let at = 0; at < files; at++) writeFileSync(join(directory, at % 2 === 0 ? `f${at}` : join("nested", `f${at}`)), "");
  const old = new Date(Date.now() - SWEEP_GRACE_MS - 1000);
  const now = Date.now();
  utimesSync(directory, old, old);
  const count = (path: string): number => readdirSync(path, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? 1 + count(join(path, entry.name)) : 1), 0);
  assert.equal(count(directory), files + 1);
  await sweepRunTemporary(sweepContext(base, [ended("A11-1")], { now }));
  assert.equal(count(setAsideIn(base)), files + 1 - MAX_REMOVALS_PER_PASS, "a pass removes its budget and no more");
  assert.equal(existsSync(directory), false, "what is left is under the name of a removal");
  await sweepRunTemporary(sweepContext(base, [ended("A11-1")], { now }));
  assert.deepEqual(readdirSync(base), [], "the next pass finishes it, young as removing its children made it");
});

test("A11-279: the sweep keeps the directory of a live run, of a run that holds a workspace, and of a batch's run, whatever their age", async () => {
  const base = temporaryDirectory("run-isolation-");
  const old = new Date(Date.now() - SWEEP_GRACE_MS - 1000);
  for (const id of ["A11-1", "A11-2", "b-1", "A11-4"]) { mkdirSync(runTemporaryDirectory(base, id)); utimesSync(runTemporaryDirectory(base, id), old, old); }
  const entries: Partial<Entry>[] = [
    { ticket: { key: "A11-1" } as Entry["ticket"], phase: "running" },
    { ticket: { key: "A11-2" } as Entry["ticket"], phase: "finished", workspace: "w9" },
    { ticket: { key: "A11-3" } as Entry["ticket"], phase: "starting", batch: "b-1" },
    ended("A11-4"),
  ];
  await sweepRunTemporary(sweepContext(base, entries, { now: Date.now() }));
  assert.deepEqual(readdirSync(base).toSorted(compareCodeUnits), ["run-t-A11-1", "run-t-A11-2", "run-t-b-1"]);
});

test("A11-279: a base that does not exist is nothing to sweep", async () => {
  const now = Date.now();
  const missing = join(temporaryDirectory("run-isolation-"), "missing");
  await assert.doesNotReject(async () => await sweepRunTemporary(sweepContext(missing, [], { now })));
});

test("A11-279: the sweep touches the directory of a held run on every pass and makes it again if it is gone, so another instance's sweep never finds it old", async () => {
  const base = temporaryDirectory("run-isolation-");
  const now = Date.now();
  const old = new Date(now - 3 * SWEEP_GRACE_MS);
  mkdirSync(runTemporaryDirectory(base, "A11-1"));
  utimesSync(runTemporaryDirectory(base, "A11-1"), old, old);
  const entries: Partial<Entry>[] = [{ ticket: { key: "A11-1" } as Entry["ticket"], phase: "running" }, { ticket: { key: "A11-2" } as Entry["ticket"], phase: "finished", workspace: "w2" }];
  await sweepRunTemporary(sweepContext(base, entries, { now }));
  assert.equal(statSync(runTemporaryDirectory(base, "A11-1")).mtimeMs, now, "touched to the pool's clock");
  assert.ok(existsSync(runTemporaryDirectory(base, "A11-2")), "a parked run's directory that was removed is made again");
  await sweepRunTemporary(sweepContext(base, [], { now: now + SWEEP_GRACE_MS - 1 }));
  assert.deepEqual(readdirSync(base).toSorted(compareCodeUnits), ["run-t-A11-1", "run-t-A11-2"]);
});

test("A11-279: a run's directory that is a symlink is removed as itself and its target is left", async () => {
  const base = temporaryDirectory("run-isolation-");
  const elsewhere = temporaryDirectory("run-isolation-target-");
  writeFileSync(join(elsewhere, "keep.txt"), "not a run's");
  symlinkSync(elsewhere, join(base, "run-t-LINK"));
  await sweepRunTemporary(sweepContext(base, [], { now: Date.now() }));
  assert.deepEqual([readdirSync(base), readdirSync(elsewhere)], [[], ["keep.txt"]]);
});

/**
 * A base holding a directory for each of `labels`, each last modified three graces before `now`.
 * @param labels the names of the directories to make
 * @param now the clock the directories' ages are counted from
 */
function baseWithOld(labels: readonly string[], now: number): string {
  const base = temporaryDirectory("run-isolation-");
  const old = new Date(now - 3 * SWEEP_GRACE_MS);
  for (const label of labels) { mkdirSync(runTemporaryDirectory(base, label)); utimesSync(runTemporaryDirectory(base, label), old, old); }
  return base;
}

test("A11-303: the sweep keeps the directory of a session herdr lists though no queue entry owns it (a reviewer, a new-ticket run), touches it, and takes it once herdr no longer lists it", async () => {
  const now = Date.now();
  const base = baseWithOld(["reviewer-nbl-ui-7", "reviewer-nbl-ui-8"], now);
  writeFileSync(join(runTemporaryDirectory(base, "reviewer-nbl-ui-8"), "ae-pw-leftover"), "from an acceptance run");
  utimesSync(runTemporaryDirectory(base, "reviewer-nbl-ui-8"), new Date(now - 3 * SWEEP_GRACE_MS), new Date(now - 3 * SWEEP_GRACE_MS));
  await sweepRunTemporary(sweepContext(base, [], { now, listed: ["reviewer-nbl-ui-7"] }));
  assert.deepEqual(readdirSync(base), ["run-t-reviewer-nbl-ui-7"], "the listed reviewer's directory stays, the unlisted one's is gone");
  assert.equal(statSync(runTemporaryDirectory(base, "reviewer-nbl-ui-7")).mtimeMs, now, "and is touched, so another instance's sweep finds it young");
  await sweepRunTemporary(sweepContext(base, [], { now: now + SWEEP_GRACE_MS - 1, listed: [] }));
  assert.deepEqual(readdirSync(base), ["run-t-reviewer-nbl-ui-7"], "the pass that no longer lists it is inside the grace of the last touch");
  await sweepRunTemporary(sweepContext(base, [], { now: now + SWEEP_GRACE_MS, listed: [] }));
  assert.deepEqual(readdirSync(base), [], "and once the grace has passed with the workspace gone, so is it");
});

test("A11-303: herdr that cannot be listed takes no directory a queue entry does not own, and a directory of an ended queue run is taken without asking herdr", async () => {
  const now = Date.now();
  const base = baseWithOld(["reviewer-nbl-ui-7", "A11-1"], now);
  await sweepRunTemporary(sweepContext(base, [ended("A11-1")], { now, refused: true }));
  assert.deepEqual(readdirSync(base), ["run-t-reviewer-nbl-ui-7"], "no listing says nothing of the reviewer, so its directory is left; the ended run's is its queue entry's to say");
  await sweepRunTemporary(sweepContext(base, [], { now, listed: [] }));
  assert.deepEqual(readdirSync(base), [], "listed, and not there, it goes");
});

/**
 * A base holding the directory of an ended run with `count` files, last modified long enough before `now` to be swept.
 * @param count how many files the run left
 * @param now the clock the directory's age is counted from
 */
function baseWithBacklog(count: number, now: number): Backlog {
  const base = temporaryDirectory("run-isolation-");
  const directory = runTemporaryDirectory(base, "A11-1");
  mkdirSync(directory);
  for (let at = 0; at < count; at++) writeFileSync(join(directory, `f${at}`), "");
  const old = new Date(now - 3 * SWEEP_GRACE_MS);
  utimesSync(directory, old, old);
  return { base, directory };
}

/**
 * A `/tmp` stand-in holding `count` files old enough at `now` for the legacy sweep to take.
 * @param count how many files to make
 * @param now the clock their ages are counted from
 */
function legacyWithOld(count: number, now: number): string {
  const root = temporaryDirectory("run-isolation-legacy-");
  const old = new Date(now - 2 * LEGACY_MIN_AGE_MS);
  for (let at = 0; at < count; at++) {
    writeFileSync(join(root, `ae-${at}`), "");
    utimesSync(join(root, `ae-${at}`), old, old);
  }
  return root;
}

/**
 * The lines logged about a backlog while `act` runs.
 * @param act the sweeps to watch
 */
async function backlogLinesDuring(act: WatchedStep): Promise<string[]> {
  const written: string[] = [];
  await captureInto(written, act);
  return written.filter((line) => line.includes("goes in the next passes"));
}

/**
 * Run `act` with every write to standard error kept in `written`, and put standard error back when it ends.
 * @param written where each write is kept
 * @param act the sweeps to watch
 */
async function captureInto(written: string[], act: WatchedStep): Promise<void> {
  const write = process.stderr.write;
  try {
    process.stderr.write = ((line: string) => { written.push(line); return true; }) as typeof process.stderr.write;
    await act();
  } finally {
    process.stderr.write = write;
  }
}

test("HEY-457: a backlog of run directories does not keep /tmp from its turn, and a pass removes MAX_REMOVALS_PER_PASS in all, at most LEGACY_REMOVALS_PER_PASS of them in /tmp", async () => {
  const now = Date.now();
  const { base } = baseWithBacklog(MAX_REMOVALS_PER_PASS + 50, now);
  const legacyRoot = legacyWithOld(150, now);
  await sweepRunTemporary(sweepContext(base, [ended("A11-1")], { now, legacyRoot }));
  assert.equal(readdirSync(legacyRoot).length, 50, "/tmp had its 100 and no more");
  assert.equal(readdirSync(setAsideIn(base)).length, 150, "the run directories had the other 400 of their 550");
});

test("HEY-457: what /tmp does not use of its share goes to the run directories", async () => {
  const now = Date.now();
  const clean = baseWithBacklog(MAX_REMOVALS_PER_PASS + 50, now);
  await sweepRunTemporary(sweepContext(clean.base, [ended("A11-1")], { now, legacyRoot: legacyWithOld(0, now) }));
  assert.equal(readdirSync(setAsideIn(clean.base)).length, 50, "a clean /tmp costs the run directories nothing");
  const partly = baseWithBacklog(MAX_REMOVALS_PER_PASS + 50, now);
  await sweepRunTemporary(sweepContext(partly.base, [ended("A11-1")], { now, legacyRoot: legacyWithOld(30, now) }));
  assert.equal(readdirSync(setAsideIn(partly.base)).length, 80, "/tmp used 30, the run directories the other 470");
});

test("HEY-457: a pool with no private base gives /tmp the whole budget of a pass", async () => {
  const now = Date.now();
  const legacyRoot = legacyWithOld(LEGACY_REMOVALS_PER_PASS + 50, now);
  await sweepRunTemporary(sweepContext(undefined, [], { now, legacyRoot }));
  assert.deepEqual(readdirSync(legacyRoot), []);
});

test("HEY-457: a backlog is said once an hour, as info, with the base and what the pass removed there", async () => {
  const start = Date.now();
  let clock = start;
  const { base, directory } = baseWithBacklog(3 * MAX_REMOVALS_PER_PASS, start);
  const context = { ...sweepContext(base, [ended("A11-1")], { now: start }), now: () => clock };
  const passAt = (at: number) => backlogLinesDuring(async () => {
    clock = at;
    if (existsSync(directory)) utimesSync(directory, new Date(start - 3 * SWEEP_GRACE_MS), new Date(start - 3 * SWEEP_GRACE_MS));
    await sweepRunTemporary(context);
  });
  const first = await passAt(start);
  assert.equal(first.length, 1);
  assert.ok(first[0]?.includes(`${base} removed ${MAX_REMOVALS_PER_PASS} entries`), first[0]);
  assert.ok(first[0]?.endsWith(" level=info\n"), first[0]);
  assert.deepEqual(await passAt(start + 60 * 60_000 - 1), [], "a second pass inside the hour says nothing");
  const anHourLater = await passAt(start + 60 * 60_000);
  assert.equal(anHourLater.length, 1, "an hour later it is said again");
  assert.deepEqual(await passAt(start + 2 * 60 * 60_000), [], "a pass that ends with budget left says nothing");
  assert.deepEqual(readdirSync(base), []);
});

test("HEY-487: a run is started with its memory folder, a held run's is made again, and an ended or unlisted run's goes from both bases without following a link", async () => {
  const base = temporaryDirectory("run-isolation-");
  const memory = { base: temporaryDirectory("run-isolation-memory-"), preload: "/state/preload.cjs" };
  const outside = temporaryDirectory("run-isolation-outside-");
  writeFileSync(join(outside, "kept"), "");
  let clock = T0;
  const made = poolFixture({ keys: ["NBF-1"], max: 3, now: () => clock, privateTmpBase: base, memory });
  await made.pool.tick();
  assert.equal(createdWith(made.herdr.calls)[0]!.ATOMAUT_MEMORY_FOLDER, join(memory.base, "run-t-NBF-1"));
  assert.ok(existsSync(join(memory.base, "run-t-NBF-1")));
  rmdirSync(join(memory.base, "run-t-NBF-1"));
  for (const under of [base, memory.base]) {
    mkdirSync(join(under, "run-t-gone", "profile"), { recursive: true });
    utimesSync(join(under, "run-t-gone"), new Date(T0), new Date(T0));
  }
  symlinkSync(outside, join(memory.base, "run-t-link"));
  clock += SWEEP_GRACE_MS + 1;
  for (let pass = 0; pass < 3; pass += 1) {
    await made.pool.tick();
    await new Promise<void>((resolve) => { setImmediate(resolve); });
  }
  assert.deepEqual(readdirSync(memory.base), ["run-t-NBF-1"]);
  assert.deepEqual(readdirSync(base), ["run-t-NBF-1"]);
  assert.deepEqual(readdirSync(outside), ["kept"]);
});

test("HEY-487: a run whose memory folder cannot be made is started without any of its variables", async () => {
  const blocked = join(temporaryDirectory("run-isolation-memory-"), "a-file");
  writeFileSync(blocked, "");
  const made = poolFixture({ keys: ["NBF-1"], max: 3, now: () => T0, privateTmpBase: temporaryDirectory("run-isolation-"), memory: { base: blocked, preload: "/state/preload.cjs" } });
  await made.pool.tick();
  const environment = createdWith(made.herdr.calls)[0]!;
  assert.deepEqual(["ATOMAUT_MEMORY_FOLDER", "ATOMAUT_SESSION_TMPDIR", "NODE_OPTIONS"].filter((name) => Object.keys(environment).includes(name)), []);
  assert.ok(environment.TMPDIR);
});

<<<<<<< HEAD
/** The one folder of `base` set aside for removal. */
function setAsideIn(base: string): string {
  const [name, ...others] = readdirSync(base).filter((each) => each.startsWith(REMOVING_PREFIX));
  assert.ok(name !== undefined && others.length === 0, `one folder is set aside under ${base}`);
  return join(base, name);
}

test("HEY-490: a run that starts again while its ended folder is removed keeps the folder it is given", async () => {
  const base = temporaryDirectory("run-isolation-");
  const directory = runTemporaryDirectory(base, "A11-1");
  mkdirSync(directory);
  for (let at = 0; at < 200; at++) writeFileSync(join(directory, `f${at}`), "");
  utimesSync(directory, new Date(0), new Date(0));
  const sweeping = sweepRunTemporary(sweepContext(base, [ended("A11-1")], { now: Date.now() }));
  while (existsSync(directory)) await new Promise((resolve) => setImmediate(resolve));
  mkdirSync(directory);
  writeFileSync(join(directory, "live"), "");
  await sweeping;
  assert.deepEqual(readdirSync(directory), ["live"]);
});

test("HEY-490: a folder that is held by the time it would be set aside is left", async () => {
  const base = temporaryDirectory("run-isolation-");
  const directory = runTemporaryDirectory(base, "A11-1");
  mkdirSync(directory);
  writeFileSync(join(directory, "kept"), "");
  utimesSync(directory, new Date(0), new Date(0));
  const entries: Partial<Entry>[] = [ended("A11-1")];
  const context = sweepContext(base, entries, { now: Date.now() });
  let reads = 0;
  const get = context.store.get;
  const rerun = () => (++reads < 3 ? get() : { ...get(), entries: [{ ticket: { key: "A11-1" }, phase: "running" } as Entry] });
  await sweepRunTemporary({ ...context, store: { ...context.store, get: rerun } });
  assert.deepEqual(readdirSync(base), ["run-t-A11-1"]);
});

test("HEY-490: a folder given to a run while the sweep is under way is left, although the sweep saw its run ended", async () => {
  const base = temporaryDirectory("run-isolation-");
  const [first, second] = [runTemporaryDirectory(base, "A11-1"), runTemporaryDirectory(base, "A11-2")];
  for (const directory of [first, second]) makeOldFolder(directory);
  const context = sweepContext(base, [ended("A11-1"), ended("A11-2")], { now: Date.now() });
  const sweeping = sweepRunTemporary(context);
  withRunTemporaryMade(context, {}, "A11-2");
  await sweeping;
  assert.equal(existsSync(join(second, "kept")), true);
});

function makeOldFolder(directory: string): void {
  mkdirSync(directory);
  writeFileSync(join(directory, "kept"), "");
  utimesSync(directory, new Date(0), new Date(0));
}
=======
test("HEY-494: the sweep removes an ended run's links, to a folder outside and to nothing, and follows neither", async () => {
  const base = temporaryDirectory("run-isolation-");
  const outside = temporaryDirectory("run-isolation-outside-");
  writeFileSync(join(outside, "kept"), "");
  mkdirSync(join(base, "run-t-A11-1"));
  symlinkSync(outside, join(base, "run-t-A11-1", "playwright_chromiumdev_profile-x"));
  symlinkSync(join(outside, "gone"), join(base, "run-t-A11-1", "git-fixture-x"));
  await sweepRunTemporary(sweepContext(base, [ended("A11-1")], { now: Date.now() + SWEEP_GRACE_MS + 1 }));
  assert.deepEqual(readdirSync(base), []);
  assert.deepEqual(readdirSync(outside), ["kept"]);
});
>>>>>>> origin/main
