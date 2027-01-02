// @ts-check
/** The marks a competition leaves on a queued run. PURE. */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Competed, Competing } from "../competition/board/board.types.ts";
import { type Queue, replace } from "./queue-entries-and-outcomes.ts";

/** The run `key` of `queue` waits, queued and marked `competing`, while its two builds compete. */
export const markCompeting = (queue: Queue, key: string, competing: Competing): Queue =>
  replace(queue, key, ({ startedAt: _begun, ...entry }) => ({ ...entry, phase: entry.phase === "starting" ? "queued" : entry.phase, competing }));

/** The competition of the run `key` of `queue` is over, and `competition` is what the run keeps of it. */
export const markCompeted = (queue: Queue, key: string, competition: Competed): Queue =>
  replace(queue, key, (entry) => ({ ...withoutKeys(entry, "competing"), competition }));
