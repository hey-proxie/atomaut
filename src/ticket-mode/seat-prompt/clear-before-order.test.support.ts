import { CONTEXT_ACTION } from "./context-window.ts";
import { prepareContext } from "./context-reset.ts";
import type { HerdrRun, PrepareContextOptions } from "./context-reset.types.ts";

/**
 * {@link prepareContext} as the tests of what a seat is sent before an order read it: `sent` is whether the seat was cleared.
 * @param run the recorder standing in for herdr
 * @param label the seat the context is prepared for
 * @param options the wait, the transcript root, the roster file and the clock
 */
export function clearBeforeOrder(run: HerdrRun, label: string, options: PrepareContextOptions = {}) {
  const { action, refusal } = prepareContext(run, label, options);
  return { sent: action === CONTEXT_ACTION.CLEARED, refusal };
}
