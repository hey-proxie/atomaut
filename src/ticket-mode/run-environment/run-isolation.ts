// @ts-check
/** The run directory's name starts with `run-`, so no removal here can leave the base, and the user tmpfiles rule ages it out after a day as a backstop for a directory this module never removed. The name holds the run's id and nothing random, so a re-seated run gets the directory it was started with, and it stays short so Unix socket paths stay under their limit. */
import { lstatSync, readdirSync, unlinkSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { requirePrivate } from "../../test-host/private-tmp.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { makeRunTemporary, RUN_TMP_PREFIX, runTemporaryName } from "../../test-host/session-tmp.ts";
import { Budget, removeWithin } from "./bounded-removal.ts";
import { sweepLegacyTmp } from "./legacy-tmp.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isLive } from "../queue/queue-entries-and-outcomes.ts";
import { log } from "../pool/pool-state.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";

export { makeRunTemporary, RUN_TMP_PREFIX, runTemporaryDirectory, runTemporaryName } from "../../test-host/session-tmp.ts";

/**
 * The most entries one pass of the sweep removes. Removal is never one recursive `rm`, since a large directory operation is what took the host down, so a directory with thousands of entries goes over a few passes.
 */
export const MAX_REMOVALS_PER_PASS = 500;

/** How long a directory must have gone unmodified before the sweep takes it: a run being started has made its directory and not yet recorded its workspace. */
export const SWEEP_GRACE_MS = 10 * 60_000;

/**
 * `env` with its private `TMPDIR` made before the run's shell exists. A directory that cannot be made leaves the run on the shared `/tmp`, said in the log, and `env` without a `TMPDIR` or a cache in it: the run is not refused for it.
 * An `env` that names no `TMPDIR` (the pool gives runs none) is returned as it is.
 * @param ctx the pool's context
 * @param env the environment the run's shell is given
 * @param runId the run's id, for the log
 */
export function withRunTmpMade(ctx: PoolContext, env: Record<string, string>, runId: string): Record<string, string> {
  const dir = env.TMPDIR;
  if (dir === undefined) return env;
  const refusal = makeRunTemporary(ctx.runTmpBase!, dir);
  if (refusal === null) return env;
  log(`${runId} was started without a private TMPDIR: ${refusal}`);
  return withoutKeys(env, "TMPDIR", "NODE_COMPILE_CACHE");
}

/**
 * The names of the run directories of every run in the queue, held or not: a directory with one of these names is a run's, and is known to be over when the run holds nothing. PURE.
 * @param ctx the pool's context, whose queue is read
 */
const queuedNames = (ctx: PoolContext): Set<string> => new Set(ctx.store.get().entries.map((entry) => runTemporaryName(entry.batch ?? entry.ticket.key)));

/** What is known of a directory no held run owns: its queue run is over or its session is gone (`ended`), its session is listed (`listed`), or herdr could not be asked and so nothing is known (`unknown`). */
type Fate = "ended" | "listed" | "unknown";

/**
 * Remove the run directories no held run or listed session owns, within {@link MAX_REMOVALS_PER_PASS} entries, and then the legacy entries in `/tmp` with what is left of them (`legacy-tmp.ts`). Does nothing for a run
 * directory when the pool gives runs no private directory (`ctx.runTmpBase` unset: every test, and an instance started without one), and nothing in `/tmp` when it names none. A directory that cannot be read or removed
 * is said, and tried at the next pass. Never throws. A pool with no private base has no run directory to list herdr for, so its pass takes no turn of the event loop for this.
 * @param ctx the pool's context
 */
export function sweepRunTmp(ctx: PoolContext): Promise<void> | void {
  const budget = new Budget(MAX_REMOVALS_PER_PASS);
  if (ctx.runTmpBase === undefined) return sweepLegacyTmp(ctx, budget);
  return sweepRunDirs(ctx, ctx.runTmpBase, budget).then(() => sweepLegacyTmp(ctx, budget));
}

/**
 * The run directories under the base nobody holds any more, removed within `budget`. herdr is asked once a pass, and only when a directory is there that no queue entry owns. The queue is read again after the answer: it moved while herdr listed.
 * @param ctx the pool's context
 * @param base the directory the run directories are under
 * @param budget the removals this pass may still make
 */
async function sweepRunDirs(ctx: PoolContext, base: string, budget: Budget): Promise<void> {
  const names = listRunDirNames(base);
  if (names === null) return;
  const sessions = names.some((name) => !queuedNames(ctx).has(name)) ? await liveSessionNames(ctx) : null;
  const held = heldNames(ctx);
  for (const name of held) keepHeld(ctx, base, name);
  removeUnownedRuns({ ctx, base, names: names.filter((each) => !held.has(each)), sessions, budget });
}

function listRunDirNames(base: string): string[] | null {
  try {
    return readdirSync(base).filter((name) => name.startsWith(RUN_TMP_PREFIX));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`the private temp directories under ${base} could not be listed: ${(err as Error).message.split("\n")[0]}`);
    return null;
  }
}

function removeUnownedRuns({ ctx, base, names, sessions, budget }: { ctx: PoolContext; base: string; names: string[]; sessions: Set<string> | null; budget: Budget; }): void {
  const queued = queuedNames(ctx);
  for (const name of names) {
    if (!sweepOne({ ctx, base, name, fate: fateOf(name, queued, sessions), budget })) return;
  }
}

function sweepOne({ ctx, base, name, fate, budget }: { ctx: PoolContext; base: string; name: string; fate: Fate; budget: Budget; }): boolean {
  if (fate === "listed") keepHeld(ctx, base, name);
  if (fate !== "ended") return true;
  if (budget.left === 0) return false;
  removeEndedOrNote({ ctx, base, name, budget });
  return true;
}

function removeEndedOrNote({ ctx, base, name, budget }: { ctx: PoolContext; base: string; name: string; budget: Budget; }): void {
  try {
    removeEnded({ ctx, base, name, budget });
  } catch (err) {
    noteRemovalFailure({ err, base, name });
  }
}

function noteRemovalFailure({ err, base, name }: { err: unknown; base: string; name: string; }): void {
  if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`the private temp directory ${join(base, name)} of a run that has ended could not be removed: ${(err as Error).message.split("\n")[0]}`);
}

/**
 * The names of the run directories the runs the board holds own: a run is held while it is live or has a workspace, since a parked run still has its agent open with this directory as its `TMPDIR`. PURE.
 * @param ctx the pool's context, whose queue is read
 */
function heldNames(ctx: PoolContext): Set<string> {
  return new Set(ctx.store.get().entries.filter((entry) => isLive(entry) || entry.workspace !== undefined).map((entry) => runTemporaryName(entry.batch ?? entry.ticket.key)));
}

/**
 * The names of the directories of the sessions herdr lists in the board's session (A11-303): a reviewer, a new-ticket run or a publish run is no queue entry, and its workspace is what says it is still there. Null when herdr
 * could not be listed, which says nothing of what is there, so no directory is taken for it. Asked without holding the loop (A11-282): the sweep runs every pass, and a synchronous listing held the board thread for as long as herdr took.
 * @param ctx the pool's context, which asks herdr
 */
async function liveSessionNames(ctx: PoolContext): Promise<Set<string> | null> {
  const agents = await readAgentsAsync((args) => ctx.herdrCall(args, HERDR_CALL_MS), { session: ctx.settings.herdrSession, say: () => {} });
  return agents === null ? null : new Set(agents.map((agent) => runTemporaryName(agent.label)));
}

/**
 * Make sure a held run's directory exists and is fresh. Two other janitors read the directory's age and know nothing of the queue: the user tmpfiles rule (`a11ign-tmp.tmpfiles.conf.in`, `mM:1d`) removes a directory
 * nothing has written in for a day, and another instance's sweep on the same base skips only a directory modified within {@link SWEEP_GRACE_MS}. A parked run answered the next morning, or a worker on a long CI wait, would
 * otherwise lose the `TMPDIR` its agent holds. A directory that is gone is made again (a run started before this change has none, and gets an unused one that the sweep removes with the run's end).
 * @param ctx the pool's context, for its clock
 * @param base the directory the run directories are under
 * @param name the run directory's name under `base`
 */
function keepHeld(ctx: PoolContext, base: string, name: string): void {
  const dir = join(base, name);
  const refusal = makeRunTemporary(base, dir);
  if (refusal !== null) return void log(`the private temp directory ${dir} of a run could not be kept: ${refusal}`);
  touchRunDir(dir, new Date(ctx.now()));
}

function touchRunDir(dir: string, at: Date): void {
  try {
    utimesSync(dir, at, at);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") log(`the private temp directory ${dir} of a run could not be touched: ${(err as Error).message.split("\n")[0]}`);
  }
}

/**
 * Remove `name` under `base` if it is not a real directory (a symlink is removed as itself, never followed), or take its contents within the budget. A directory modified inside the grace is left. One entry is removed per call.
 * @param request the directory to remove and what removes it
 * @param request.ctx the pool's context, for its clock
 * @param request.base the directory the run directories are under
 * @param request.name the run directory's name under `base`
 * @param request.budget the removals this pass may still make
 */
function removeEnded({ ctx, base, name, budget }: { ctx: PoolContext; base: string; name: string; budget: Budget; }): void {
  const dir = join(base, name);
  const info = lstatSync(dir);
  if (!info.isDirectory()) {
    unlinkSync(requirePrivate(dir, base));
    budget.spend();
  } else if (ctx.now() - info.mtimeMs >= SWEEP_GRACE_MS) {
    removeWithin(dir, (path) => requirePrivate(path, base), budget);
  }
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
