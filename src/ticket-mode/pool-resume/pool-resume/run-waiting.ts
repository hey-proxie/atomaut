// @ts-check
/** Whether a run at a prompt is waiting, not stuck: on a declared wait, or on background work of its own. */
import { isBackgroundShown } from "../../background-work/background-work.ts";
import { transcriptBackground } from "../../background-work/transcript-background.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { runPlace } from "../../pool/pool-state.ts";
import type { Entry, ResumeNote } from "../../queue/queue-entries-and-outcomes.ts";
import { BACKGROUND_WAIT_MS, deadlineOf } from "../../wait-on/wait-note.ts";
import { readScreen } from "../agent-pane.ts";
import type { ScreenRead } from "../pool-resume.types.ts";


/** Whether the run of `entry` in `context`, which an instance's restart did not interrupt, is waiting, not stuck: on its wait ({@link isOnItsWait}), or on background work ({@link hasBackgroundWork}, over the `screen` already read). */
export const isKeptWaiting = async (context: PoolContext, entry: Entry, screen: string | null): Promise<boolean> => isOnItsWait(context, entry) || hasBackgroundWork(context, entry, () => screen);

/**
 * Whether a run is on its declared wait: still inside its `until`, or stalled after the board woke it for it. That wake is A11-245's one prompt, after which the card says the run is stalled on the wait: a second
 * prompt would undo its "once".
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export const isOnItsWait = (context: PoolContext, entry: Entry): boolean => doesWaitInside(context, entry) || entry.working?.woke !== undefined;

/**
 * Whether a run's `working` note names a wait still inside its `until`: the run is waiting on it, not idle.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
const doesWaitInside = (context: PoolContext, entry: Entry): boolean => {
  const note = entry.working;
  return note !== undefined && (note.waits !== undefined || note.waitingOn !== undefined) && context.now() < deadlineOf(note);
};

/**
 * Whether the run of `entry` has background work running: what its transcript, found through `context`, shows (`over`, or `live` until {@link transcriptLiveUntil}), else what its pane shows, which
 * `screen` gives and is not asked for while the transcript answers. A pane that cannot be read shows none.
 */
export async function hasBackgroundWork(context: PoolContext, entry: Entry, screen: ScreenRead): Promise<boolean> {
  const transcript = await transcriptBackground(context, entry);
  if (transcript === "over") return false;
  if (transcript === "live" && context.now() < transcriptLiveUntil(entry)) return true;
  return doesScreenShowBackground(await screen());
}

/**
 * Until when a transcript's `live` keeps a run waiting: the deadline of its `working` note, as the stall watch and the card say it, or, with no note, {@link BACKGROUND_WAIT_MS} after `idleSince`, the
 * start of its idle clock; with no clock yet, no end. Work of an earlier Claude process is not `live` once the board can read the current process's start time
 * ({@link transcriptBackground}); where it cannot, a shell or agent whose end notice never reached the file stays `live`, and this is the only bound. PURE.
 */
export function transcriptLiveUntil({ working, idleSince }: Pick<Entry, "working" | "idleSince">): number {
  if (working !== undefined) return deadlineOf(working);
  return idleSince === undefined ? Infinity : idleSince + BACKGROUND_WAIT_MS;
}

/** Whether the pane text `screen` counts background work; a pane that could not be read shows none. PURE. */
const doesScreenShowBackground = (screen: string | null): boolean => screen !== null && isBackgroundShown(screen);

/**
 * Whether the idle watch finds background work for the run of `entry`, read through `context`. A restart's prompt that herdr refused (`resume`) is still owed, and the restart may have killed work the
 * transcript goes on showing as `live`, so the pane alone answers then.
 */
export async function hasIdleBackgroundWork(context: PoolContext, entry: Entry, resume: ResumeNote | undefined): Promise<boolean> {
  const screen = () => readScreen(context, runPlace(context, entry));
  const isOwed = resume?.after === "restart" && resume.refused !== undefined;
  return isOwed ? doesScreenShowBackground(await screen()) : hasBackgroundWork(context, entry, screen);
}
