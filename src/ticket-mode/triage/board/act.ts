// @ts-check
/**
 * The board acts on what triage found (HEY-675), in code: finish what was filed and not marked, close what is proven, add duplicates to open tickets, file the groups in order of importance, then queue them behind the work
 * already waiting. It files through the board's own routes, as `file_ticket`, `add_decision` and `filing_dismiss` do. Nothing is done while starts are held back, or past the day's ceilings.
 */
import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { record } from "../../queue-store/triage-record.ts";
import type { ActAsk, Acting, ActResult, Step } from "./act.types.ts";
import { actOnClosing } from "./act/closing.ts";
import { actOnDuplicates } from "./act/duplicates.ts";
import { actOnFiling, finishUnmarked } from "./act/filing.ts";
import { actOnQueueing } from "./act/queueing.ts";
import { standingNow } from "./standing-now.ts";

const STEPS: readonly Step[] = [finishUnmarked, actOnClosing, actOnDuplicates, actOnFiling, actOnQueueing];

/**
 * Act on the record. A step that fails is said among the failures and the next still runs; what it did not do is done by a later run.
 * @param ask what the board is reached through, the settings and the run's hold
 */
export async function act(ask: ActAsk): Promise<ActResult> {
  const acting: Acting = { ...ask, acted: { filed: [], queued: [], closed: [], added: [] }, failures: [] };
  for (const step of STEPS) {
    if (ask.hold.ask()) break;
    await taken(acting, step);
  }
  return { acted: acting.acted, failures: acting.failures };
}

async function taken(acting: Acting, step: Step): Promise<void> {
  const done = await attemptAsync(async () => step(acting, await standingNow(acting.dependencies.stateDir, record)));
  if (!done.ok) acting.failures.push(`acting: ${messageOf(done.error)}`);
}
