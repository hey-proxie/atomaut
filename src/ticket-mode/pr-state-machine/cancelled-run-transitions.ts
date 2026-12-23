// @ts-check
/**
 * The transition of the cancelled runs that block a head (A11-342, A11-403): whether to rerun, wait, stop or leave them. PURE: it reads no file, network or clock.
 */
import { MAX_CANCELLED_RUNS } from "../board-view/cancelled-rerun-words.ts";

/** The most reruns the board makes of the cancelled runs that block a head: the first run is cancelled once before any rerun, so {@link MAX_CANCELLED_RUNS} cancelled runs are the first and the reruns. */
export const MAX_CANCELLED_RERUNS = MAX_CANCELLED_RUNS - 1;

/** How many refused reruns of cancelled runs the board puts up with for one head before it stops asking. */
export const MAX_REFUSALS = 3;

/** The reruns of the cancelled runs that block a head, as the run's log records them (A11-403): taken by the host, refused by it, and whether the board stopped. */
export type CancelledTries = Readonly<{ taken: number; refused: number; stopped: boolean }>;

/**
 * What the board does about the cancelled runs that block an approved, armed head: nothing more (`leave`: it stopped, whose line the card shows, or the host refused {@link MAX_REFUSALS} reruns, each of which the run's timeline shows),
 * `ask-busy` the code host whether a run of the workflow is in progress there, `wait` while one is, `stop` and say so, or `rerun` one. `reason` says why it leaves or waits.
 */
export type CancelledStep = Readonly<{ do: "ask-busy" | "stop" | "rerun" }> | Readonly<{ do: "leave" | "wait"; reason: string }>;

/**
 * THE TRANSITION OF THE CANCELLED RUNS THAT BLOCK A HEAD (A11-342, A11-403). `tries` is what the log records at the head; `busy` is whether the code host says a run of the workflow is still in progress there, or `unread` before the
 * board asked, which it does only when the step is not `leave`. At most {@link MAX_CANCELLED_RERUNS} reruns, then one stop; refusals are asked again up to {@link MAX_REFUSALS}. PURE.
 * @param tries what the log records at the head
 * @param busy whether a run of the workflow is in progress at the head, or "unread" before the host was asked
 */
export function cancelledStep(tries: CancelledTries, busy: boolean | "unread"): CancelledStep {
  const spent = tries.taken >= MAX_CANCELLED_RERUNS;
  if (tries.stopped) return { do: "leave", reason: `the cancelled runs were rerun ${MAX_CANCELLED_RERUNS} times at the head and cancelled again: the board has stopped rerunning them` };
  if (!spent && tries.refused >= MAX_REFUSALS) return { do: "leave", reason: `the code host refused ${MAX_REFUSALS} reruns of the cancelled runs at the head: the board has stopped asking` };
  if (busy === "unread") return { do: "ask-busy" };
  if (busy) return { do: "wait", reason: "a run of the cancelled check's workflow is still in progress at the head: a rerun now would cancel it" };
  return spent ? { do: "stop" } : { do: "rerun" };
}
