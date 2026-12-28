// @ts-check
/** The run directory's name starts with `run-`, so no removal here can leave the base. The user tmpfiles rule leaves it alone (`x`, HEY-478), so this module's sweep is what removes it. The name holds the run's id and nothing random, so a re-seated run gets the directory it was started with, and it stays short so Unix socket paths stay under their limit. */
import { renameSync } from "node:fs";
import { lstat, readdir, unlink, utimes } from "node:fs/promises";
import { join } from "node:path";

import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { present } from "../../lib/present.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { requirePrivate } from "../../test-host/private-temporary.ts";
import { makeMemoryFolder, makeRunTemporary, RUN_TMP_PREFIX, runTemporaryName } from "../../test-host/session-temporary.ts";
import { MEMORY_FOLDER_ENV, NODE_OPTIONS_ENV, SESSION_TMPDIR_ENV } from "../memory-folder/environment.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import { log } from "../pool/pool-state.ts";
import { isLive } from "../queue/queue-entries-and-outcomes.ts";
import { Budget, isRemovedWithin } from "./bounded-removal.ts";
import { sweepLegacyTemporary } from "./legacy-temporary.ts";
import type { DirectorySweep, Fate, HeldDirectory, RunDirectoryOptions, RunEndedOptions, UnownedRunsOptions } from "./run-isolation.types.ts";
import { emptierState, isSetAside, MACHINE_SEAMS, noteRemovalFailure, REMOVING_PREFIX, startEmptier } from "./set-aside-emptier.ts";
import type { EmptierSeams } from "./set-aside-emptier.types.ts";
export { makeRunTemporary, RUN_TMP_PREFIX, runTemporaryDirectory, runTemporaryName } from "../../test-host/session-temporary.ts";
export { REMOVING_PREFIX } from "./set-aside-emptier.ts";


/**
 * The most entries one pass of the sweep removes in the memory folders, and in `/tmp` in a pool with no private base. Removal is never one recursive `rm`, since a large directory operation is what took the host down, so a directory
 * with thousands of entries goes over a few passes. The run directories on the drive are not emptied in the pass (`set-aside-emptier.ts`).
 */
export const MAX_REMOVALS_PER_PASS = 500;

/** The most entries a pass removes in `/tmp` in a pool with a private base. */
export const LEGACY_REMOVALS_PER_PASS = 100;

/** The most ended run directories on the drive one pass sets aside: the rename is synchronous, and a pressed disk can hold it. */
export const SET_ASIDE_PER_PASS = 5;

/** How long a directory must have gone unmodified before the sweep takes it: a run being started has made its directory and not yet recorded its workspace. */
export const SWEEP_GRACE_MS = 10 * 60_000;

/** The folders given to a run since the pool's sweep began: the sweep read herdr's sessions before them, so it takes none of them. */
const givenOut = new WeakMap<PoolContext, Set<string>>();

/**
 * `env` with its private `TMPDIR` and its memory folder made before the run's shell exists. A directory that cannot be made leaves the run on the shared `/tmp`, said in the log, and `env` without a `TMPDIR` or a cache in it: the run is not refused for it.
 * A memory folder that cannot be made leaves the run without one (HEY-487). An `env` that names no `TMPDIR` (the pool gives runs none) is returned as it is.
 * @param context the pool's context
 * @param environment the environment the run's shell is given
 * @param runId the run's id, for the log
 */
export function withRunTemporaryMade(context: PoolContext, environment: Record<string, string>, runId: string): Record<string, string> {
  givenOut.get(context)?.add(runTemporaryName(runId));
  const directory = environment.TMPDIR;
  if (directory === undefined) return environment;
  const refusal = makeRunTemporary(present(context.runTmpBase, "the base of the private temp directories"), directory);
  if (refusal === null) return withMemoryFolderMade(context, environment, runId);
  log(`${runId} was started without a private TMPDIR: ${refusal}`);
  return withoutKeys(environment, "TMPDIR", "NODE_COMPILE_CACHE", ...memoryKeysOf(environment));
}

function withMemoryFolderMade(context: PoolContext, environment: Record<string, string>, runId: string): Record<string, string> {
  if (environment[MEMORY_FOLDER_ENV] === undefined) return environment;
  const refusal = makeMemoryFolder(present(context.memory, "the place of the memory folders").base, runTemporaryName(runId));
  if (refusal === null) return environment;
  log(`${runId} was started without a memory folder: ${refusal}`);
  return withoutKeys(environment, ...memoryKeysOf(environment));
}

/** The keys of `environment` that its memory folder brought: none without one, so a `NODE_OPTIONS` of another's is left. PURE. */
const memoryKeysOf = (environment: Record<string, string>): string[] =>
  (environment[MEMORY_FOLDER_ENV] === undefined ? [] : [MEMORY_FOLDER_ENV, SESSION_TMPDIR_ENV, NODE_OPTIONS_ENV]);

/**
 * The names of the run directories of every run in the queue, held or not: a directory with one of these names is a run's, and is known to be over when the run holds nothing. PURE.
 * @param context the pool's context, whose queue is read
 */
const queuedNames = (context: PoolContext): Set<string> => new Set(context.store.get().entries.map((entry) => runTemporaryName(entry.batch ?? entry.ticket.key)));
/**
 * Sweep the legacy entries in `/tmp` (`legacy-temporary.ts`), set aside the run directories no held run or listed session owns, and start emptying them beside the pass (`set-aside-emptier.ts`). Does nothing for a run directory when
 * the pool gives runs no private directory (`context.runTmpBase` unset: every test, and an instance started without one), and nothing in `/tmp` when it names none. A directory that cannot be read or removed is said, and
 * tried again later. Never throws. A pool with no private base has no run directory to list herdr for, so `/tmp` has {@link MAX_REMOVALS_PER_PASS} and its pass takes no turn of the event loop.
 * @param context the pool's context
 * @param seams the pause, pressure read and clock of the emptier
 */
export function sweepRunTemporary(context: PoolContext, seams: EmptierSeams = MACHINE_SEAMS): Promise<void> | void {
  givenOut.set(context, new Set());
  if (context.runTmpBase === undefined) return sweepLegacyTemporary(context, new Budget(MAX_REMOVALS_PER_PASS));
  return sweepLegacyThenRunDirectories(context, context.runTmpBase, seams);
}

/**
 * Sweep `/tmp` within {@link LEGACY_REMOVALS_PER_PASS}, then set aside at most {@link SET_ASIDE_PER_PASS} ended run directories under `base`.
 * The memory folders are swept by the same rule and emptied in the pass (HEY-487): they are not on the drive, and freeing memory does not wait.
 * @param context the pool whose run directories are swept
 * @param base the directory the run directories are under
 * @param seams the pause, pressure read and clock of the emptier
 */
async function sweepLegacyThenRunDirectories(context: PoolContext, base: string, seams: EmptierSeams): Promise<void> {
  emptierState(context);
  await sweepLegacyTemporary(context, new Budget(LEGACY_REMOVALS_PER_PASS));
  let asked: Promise<Set<string> | null> | undefined;
  const listSessions = () => (asked ??= liveSessionNames(context));
  await sweepRunDirectories({ context, base, budget: new Budget(SET_ASIDE_PER_PASS), isEmptiedInPass: false, listSessions, make: (name) => makeRunTemporary(base, join(base, name)) });
  startEmptier(context, base, seams);
  const memory = context.memory?.base;
  if (memory !== undefined) await sweepRunDirectories({ context, base: memory, budget: new Budget(MAX_REMOVALS_PER_PASS), isEmptiedInPass: true, listSessions, make: (name) => makeMemoryFolder(memory, name) });
}

/**
 * The run directories under the base nobody holds any more, taken within `budget`. herdr is asked once a pass, and only when a directory is there that no queue entry owns. The queue is read again after the answer: it moved while herdr listed.
 * @param sweep one base's sweep
 * @param sweep.context the pool's context
 * @param sweep.base the directory the run directories are under
 * @param sweep.budget what this pass may still take: directories set aside, or entries removed where they are emptied in the pass
 * @param sweep.isEmptiedInPass whether this pass empties what it sets aside
 * @param sweep.listSessions the pass's one listing of herdr's sessions
 * @param sweep.make how a held run's directory is made again
 */
async function sweepRunDirectories({ context, base, budget, isEmptiedInPass, listSessions, make }: DirectorySweep): Promise<void> {
  const names = await listRunDirectoryNames(base);
  if (names === null) return;
  const sessions = names.some((name) => !queuedNames(context).has(name)) ? await listSessions() : null;
  const held = heldNames(context);
  for (const name of held) await keepHeld({ context, base, name, make });
  await removeUnownedRuns({ context, base, names: names.filter((each) => !held.has(each)), sessions, budget, isEmptiedInPass, make });
}

async function listRunDirectoryNames(base: string): Promise<string[] | null> {
  try {
    const names = await readdir(base);
    return names.filter((name) => name.startsWith(RUN_TMP_PREFIX));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`the private temp directories under ${base} could not be listed: ${(error as Error).message.split("\n", 1)[0]}`);
    return null;
  }
}

async function removeUnownedRuns({ names, sessions, ...sweep }: UnownedRunsOptions): Promise<void> {
  for (const name of names) {
    const fate = isSetAside(name) ? "ended" : fateOf(name, queuedNames(sweep.context), sessions);
    await sweepOne({ ...sweep, name, fate });
  }
}

/** Touch a listed directory, or take an ended one while the budget of `run` lasts: `fate` says which, and `make` makes a listed one again. Every name is looked at, whatever the budget. */
async function sweepOne({ fate, make, ...run }: RunDirectoryOptions): Promise<void> {
  if (fate === "listed") await keepHeld({ context: run.context, base: run.base, name: run.name, make });
  if (fate === "ended" && run.budget.left > 0) await removeEndedOrNote(run);
}

async function removeEndedOrNote(run: RunEndedOptions): Promise<void> {
  try {
    await removeEnded(run);
  } catch (error) {
    noteRemovalFailure({ error, base: run.base, name: run.name });
  }
}

/**
 * The names of the run directories the runs the board holds own: a run is held while it is live or has a workspace, since a parked run still has its agent open with this directory as its `TMPDIR`. PURE.
 * @param context the pool's context, whose queue is read
 */
function heldNames(context: PoolContext): Set<string> {
  return new Set(context.store.get().entries.filter((entry) => isLive(entry) || entry.workspace !== undefined).map((entry) => runTemporaryName(entry.batch ?? entry.ticket.key)));
}

/**
 * The names of the directories of the sessions herdr lists in the board's session (A11-303): a reviewer, a new-ticket run or a publish run is no queue entry, and its workspace is what says it is still there. Null when herdr
 * could not be listed, which says nothing of what is there, so no directory is taken for it. Asked without holding the loop (A11-282): the sweep runs every pass, and a synchronous listing held the board thread for as long as herdr took.
 * @param context the pool's context, which asks herdr
 */
async function liveSessionNames(context: PoolContext): Promise<Set<string> | null> {
  const agents = await readAgentsAsync({ run: (commandArguments) => context.herdrCall(commandArguments, HERDR_CALL_MS), session: context.settings.herdrSession, say: () => {} });
  return agents === null ? null : new Set(agents.map((agent) => runTemporaryName(agent.label)));
}

/**
 * Make sure a held run's directory exists and is fresh. Another instance's sweep on the same base knows nothing of the queue and reads the
 * directory's age: it skips only a directory modified within {@link SWEEP_GRACE_MS}. A parked run answered the next morning, or a worker on a long CI wait, would otherwise lose the `TMPDIR` its agent holds. A directory that is gone is made again (a run started before this change has none, and gets an unused one that the sweep removes with the run's end).
 * @param held the run's directory
 * @param held.context the pool's context, for its clock
 * @param held.base the directory the run directories are under
 * @param held.name the run directory's name under `base`
 * @param held.make how it is made when it is gone
 */
async function keepHeld({ context, base, name, make }: HeldDirectory): Promise<void> {
  const directory = join(base, name);
  const refusal = make(name);
  if (refusal !== null) return void log(`the private temp directory ${directory} of a run could not be kept: ${refusal}`);
  await touchRunDirectory(directory, new Date(context.now()));
}

async function touchRunDirectory(directory: string, at: Date): Promise<void> {
  try {
    await utimes(directory, at, at);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`the private temp directory ${directory} of a run could not be touched: ${(error as Error).message.split("\n", 1)[0]}`);
  }
}

/**
 * Remove `name` under `base` if it is not a real directory (a symlink is removed as itself, never followed), or set it aside, and empty it within the budget where the pass does that. A directory modified inside the grace is left.
 * A directory already set aside is left to the emptier where the pass does not empty.
 * @param request the directory to remove and what removes it
 * @param request.context the pool's context, for its clock
 * @param request.base the directory the run directories are under
 * @param request.name the run directory's name under `base`
 * @param request.budget what this pass may still take
 * @param request.isEmptiedInPass whether this pass empties what it sets aside
 */
async function removeEnded({ context, base, name, budget, isEmptiedInPass }: RunEndedOptions): Promise<void> {
  if (!isEmptiedInPass && isSetAside(name)) return;
  const directory = join(base, name);
  const info = await lstat(directory);
  if (!info.isDirectory()) return unlinkRun(directory, base, budget);
  if (!isSetAside(name) && context.now() - info.mtimeMs < SWEEP_GRACE_MS) return;
  const doomed = isSetAside(name) ? directory : setAside({ context, base, name });
  if (doomed === null) return;
  if (isEmptiedInPass) await isRemovedWithin(doomed, (path) => requirePrivate(path, base), budget);
  else budget.spend();
}

async function unlinkRun(directory: string, base: string, budget: RunEndedOptions["budget"]): Promise<void> {
  await unlink(requirePrivate(directory, base));
  budget.spend();
}

/**
 * Rename the folder `name` of an ended run out of the way, in one step, before it is removed: the board works on while it is emptied, and a run that starts again under that name gets a fresh folder. The queue is read just before
 * the rename, with nothing between them, and a folder held by then, or given to a run since the pass began, is left: null.
 * @param run the ended run's folder
 * @param run.context the pool's context, whose queue and clock are read
 * @param run.base the directory the run directories are under
 * @param run.name the folder's name under `base`
 */
function setAside({ context, base, name }: Pick<RunEndedOptions, "context" | "base" | "name">): string | null {
  if (heldNames(context).has(name) || givenOut.get(context)?.has(name) === true) return null;
  const aside = join(base, `${REMOVING_PREFIX}${context.now()}-${name}`);
  renameSync(requirePrivate(join(base, name), base), requirePrivate(aside, base));
  return aside;
}

/**
 * The fate of the directory `name`: a queue entry that holds nothing is over without asking herdr; any other name is a session, and herdr's listing says whether it is still there. PURE.
 * @param name the directory's name
 * @param queued the names of the run directories of the queue's entries
 * @param listed the names herdr lists in the board's session, or null when it could not be listed
 */
function fateOf(name: string, queued: ReadonlySet<string>, listed: ReadonlySet<string> | null): Fate {
  if (queued.has(name)) return "ended";
  if (listed === null) return "unknown";
  return listed.has(name) ? "listed" : "ended";
}
