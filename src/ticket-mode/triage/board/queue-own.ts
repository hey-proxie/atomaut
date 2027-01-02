// @ts-check
/**
 * A ticket triage filed, queued as the board's own (HEY-675): planned first, on the saved choice, marked as queued for triage and as a finding, so that it gives way to a person's work and starts after every waiting
 * ticket that has a priority.
 */
import { findingKeys } from "../../board-filing/descent/chains.ts";
import { markQueuedBy } from "../../queue/run-log.ts";
import type { OwnQueueing } from "./queue-own.types.ts";

/**
 * Queue the ticket `key` on `board`, which queues, holds the queue and the state directory and reads the saved choice: why the queue refused it, or null.
 */
export async function queueOwn(board: OwnQueueing, key: string): Promise<string | null> {
  const { store, queueWritten, stateDir, choice } = board;
  const answer = await queueWritten([key], { ...choice(), plan: true }, () => true);
  if ("refused" in answer) return answer.refused;
  const findings = new Set([...findingKeys(stateDir, store.get().entries), key]);
  store.set(markQueuedBy(store.get(), [key], { by: "board", reason: "triage", findings }));
  return null;
}
