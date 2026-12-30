// @ts-check
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { isStillSpent } from "../queue-store/queue/allowance-hold.ts";
import type { AllowanceRead, RunSeen } from "./allowance.types.ts";
import { paneAllowance } from "./allowance/limit-menu.ts";
import { CLEAR } from "./allowance/read-results.ts";
import { transcriptAllowance } from "./allowance/transcript.ts";

/**
 * What a running run's worker's allowance is, on the status herdr reads for it (`seen`). A working agent is clear, and nothing is read for it. The transcript decides first; a
 * `blocked` agent whose transcript has not said it has its pane read for the limit menu, and a pane read that shows another dialog is clear. So does a `blocked` agent whose
 * transcript's reset has passed: the message is then the last one said, not what holds the agent now, and a dialog on its pane is a person's to see, not hidden behind the
 * hold. It is judged on the message's own reset, not on the hold, so a hold dropped for the dialog is not taken again from the same message on the next pass.
 * A worker out of allowance is not a worker that stopped: Claude Code ends its turn with the limit message as the session's own reply, and often shows the limit menu on the pane, so the run waits for the reset.
 * The transcript is read first because it is the only place the message has a time, so a short-form reset is fixed to the right day; both reads run without holding the loop.
 *
 * @param context the pool's context, which reads the transcripts and the panes
 * @param entry the run's entry on the queue
 * @param options the run's agent and its status
 * @param options.place where the run's agent is in herdr
 * @param options.seen the agent's status as herdr reads it, such as `working`, `blocked` or `idle`
 */
export async function readAllowance(context: PoolContext, entry: Entry, options: RunSeen): Promise<AllowanceRead> {
  const { place, seen } = options;
  if (seen === "working") return CLEAR;
  const said = await transcriptAllowance(context, entry);
  if (seen === "idle" || seen === "done" || isSaidStillSpent(said, context.now())) return said;
  const shown = await paneAllowance(context, entry, place);
  return shown.state === "unknown" ? said : shown;
}

/**
 * Whether a read of the transcript says the allowance is spent, with its reset not yet passed by {@link ALLOWANCE_GRACE_MS}. PURE.
 *
 * @param said what the transcript read says of the allowance
 * @param now the clock, in milliseconds
 */
const isSaidStillSpent = (said: AllowanceRead, now: number): boolean => said.state === "spent" && isStillSpent(said.spent.until, now);
