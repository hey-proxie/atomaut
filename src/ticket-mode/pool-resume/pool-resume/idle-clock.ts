/** The idle clock of a run, as the queue keeps it: since when it sits at a prompt, and whether background work runs meanwhile. PURE. */

import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";

/** A run first seen idle at a prompt: its idle clock starts at `since`. PURE. */
export const idleFrom = (since: number) => (queue: Queue, key: string): Queue => replace(queue, key, (entry) => ({ ...entry, idleSince: since }));

/**
 * A run seen working, waiting, or answered by a person (HEY-5), has no idle clock. Written only when it had one. PURE.
 * @param queue The queue as the store holds it.
 * @param key The ticket's key.
 */
export const idleCleared = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => entry.idleSince === undefined ? entry : withoutKeys(entry, "idleSince", "idleBackground"));

/** An idle run with background work running: kept on the run, so `needs_attention` does not list it as idle (HEY-5). Written only when it was not marked: `queue` with the run of `key` so marked. PURE. */
export const markBackground = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => (entry.idleBackground === true ? entry : { ...entry, idleBackground: true }));

/** An idle run with no background work now. Written only when it was marked: `queue` with the run of `key` so unmarked. PURE. */
export const unmarkBackground = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => (entry.idleBackground === true ? withoutKeys(entry, "idleBackground") : entry));
