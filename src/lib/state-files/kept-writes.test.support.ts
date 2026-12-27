/** Test support: how a test that turned background writing on turns it off again. */
import { keptIdle, stopBackgroundWrites } from "./kept-writes.ts";

/** Waits until the writer says nothing is pending, then writes at once again: stopped with a write under way, its neighbour file could appear after the test removed its folder. */
export async function endBackgroundWrites(): Promise<void> {
  await keptIdle();
  stopBackgroundWrites();
}
