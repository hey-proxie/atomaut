// @ts-check
/**
 * A permission prompt on a pane herdr calls `working` (HEY-427). While a main agent waits for its background subagent herdr reports the pane as working, whatever the subagent is stopped at, so the board reads some
 * of those screens itself, and a run whose screen shows a prompt is listed as `blocked`: everything after the listing then treats it as one.
 *
 * WHICH PANES ARE READ. A pane first seen working is due {@link SCREEN_DUE_MS} later, and so is one last read that long ago. A pass reads the due ones, longest unread first, at most half of the working panes rounded up
 * ({@link readLimit}: 3 of 5). Beside that limit, on every pass and quick look, is read a pane whose last read showed a prompt, a run that waits for a person and a run with a decline its agent was not told of. So with
 * the 30 s pass a prompt is found within 90 s. A run listed as blocked is then read again by the watches that read a blocked pane.
 *
 * WHAT IS REMEMBERED is kept in memory for each pool, and dropped for a run that is no longer listed as working, or whose workspace changed.
 */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { runPlace } from "../../pool/pool-state.ts";
import { isUntoldDecline, readPane } from "../../pool-resume/pool-decline.ts";
import type { Listed } from "../run-state.types.ts";
import type { ScreenPane, ScreenPanes, ScreenReads, WorkingLook, WorkingRun } from "./working-screens.types.ts";

/** How long after a pane was last read (or first seen working) it is due to be read again. */
export const SCREEN_DUE_MS = 45_000;

/**
 * The most panes one pass reads for being due: half of the `working` ones, rounded up. PURE.
 * @param working how many runs herdr lists as working
 */
export const readLimit = (working: number): number => Math.ceil(working / 2);

const memories = new WeakMap<PoolContext, ScreenPanes>();

/**
 * Whether the last screen read of the run `name` showed a prompt. Where herdr lists that run as working, the board either listed it as blocked or could not read its screen again, so no message may be typed to it.
 * @param context the pool
 * @param name the run's herdr name
 */
export const isPromptBehindWorking = (context: PoolContext, name: string): boolean => memories.get(context)?.get(name)?.shown === true;

/**
 * Read the screens that are due among the running runs `status` lists as working, and set to `blocked` in it each run whose screen shows a prompt. A screen that cannot be read changes nothing: the run stays as
 * listed, except that one already waiting for a person on a prompt stays blocked.
 * @param context the pool
 * @param status each run's status by label, from the listing
 * @param how whether this is a quick look, which reads no pane for being due
 * @param how.quick whether this is a quick look
 */
export async function correctWorkingStatus(context: PoolContext, status: Map<string, string>, { quick }: Pick<Listed, "quick">): Promise<void> {
  const panes = memories.get(context) ?? new Map<string, ScreenPane>();
  memories.set(context, panes);
  const working = workingRuns(context, status);
  forgetAllBut(panes, working);
  const looks = working.map((run) => lookAt(context, panes, run));
  const always = looks.filter((look) => isAlwaysRead(context, look));
  const chosen = quick ? always : [...always, ...dueLooks(context, looks)];
  await Promise.all(chosen.map((look) => readScreenOf({ context, panes, status }, look)));
}

/** The running runs of the pool `context` that `status` lists as working, one for each herdr name: a batch's is its first ticket's. */
function workingRuns(context: PoolContext, status: ReadonlyMap<string, string>): WorkingRun[] {
  const running = context.store.get().entries.filter((each) => each.phase === "running");
  const named = running.map((entry): WorkingRun => ({ name: runPlace(context, entry).name, entry }));
  return new Map(named.toReversed().map((run) => [run.name, run])).values().filter(({ name }) => status.get(name) === "working").toArray();
}

function forgetAllBut(panes: ScreenPanes, working: readonly WorkingRun[]): void {
  const kept = new Set(working.map(({ name }) => name));
  for (const name of panes.keys()) if (!kept.has(name)) panes.delete(name);
}

/**
 * What is remembered of the pane of `run`, started now when it is new or its workspace changed. A run already waiting for a person is taken to show a prompt until a read says otherwise, so a failed first read after a
 * restart neither flips it back nor lets a message be typed to it.
 * @param context the pool, whose clock dates a new pane
 * @param panes what the pool remembers
 * @param run the working run
 */
function lookAt(context: PoolContext, panes: ScreenPanes, run: WorkingRun): WorkingLook {
  const workspace = run.entry.workspace ?? "";
  const held = panes.get(run.name);
  const pane = held?.workspace === workspace ? held : { workspace, readAt: context.now(), shown: run.entry.waiting === true };
  panes.set(run.name, pane);
  return { ...run, pane };
}

/** Whether the pane of a look, with its `entry` and `pane`, is read on every pass and quick look of the pool `context`, outside the limit. */
const isAlwaysRead = (context: PoolContext, { entry, pane }: WorkingLook): boolean => pane.shown || entry.waiting === true || isUntoldDecline(context, entry);

/** The panes of `looks` a pass of the pool `context` reads for being due: the longest unread first, up to the limit. */
function dueLooks(context: PoolContext, looks: readonly WorkingLook[]): WorkingLook[] {
  const now = context.now();
  const due = looks.filter((look) => !isAlwaysRead(context, look) && now - look.pane.readAt >= SCREEN_DUE_MS);
  return due.toSorted((one, two) => one.pane.readAt - two.pane.readAt).slice(0, readLimit(looks.length));
}

async function readScreenOf({ context, panes, status }: ScreenReads, { name, entry, pane }: WorkingLook): Promise<void> {
  const readAt = context.now();
  panes.set(name, { ...pane, readAt });
  const read = await readPane(context, runPlace(context, entry));
  const isShown = read.read === "shown" ? read.prompt !== null : (panes.get(name) ?? pane).shown;
  panes.set(name, { ...pane, readAt, shown: isShown });
  const isSure = read.read === "shown" || entry.waiting === true;
  if (isShown && isSure) status.set(name, "blocked");
}
