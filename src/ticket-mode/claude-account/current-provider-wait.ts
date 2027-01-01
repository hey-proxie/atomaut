// @ts-check
import type { ProviderWait, WaitingRun } from "./provider-wait.types.ts";

/**
 * The wait for the model provider that is the present agent's, or undefined: one recorded before the run started was an earlier agent's. PURE.
 * @param run what the queue says of the run
 * @param run.providerWait the wait on record
 * @param run.startedAt when the run started
 */
export function currentProviderWait({ providerWait, startedAt = 0 }: WaitingRun): ProviderWait | undefined {
  return providerWait !== undefined && providerWait.at >= startedAt ? providerWait : undefined;
}
