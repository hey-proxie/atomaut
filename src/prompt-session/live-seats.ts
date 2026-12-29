/** Which seats have a queue something delivers from. */

/**
 * The seats the chat listener serves: they take a chat message while working (HEY-69, {@link promptable}), since a message that waits for the turn to end is late, and
 * what is queued for one is delivered by the listener once the seat is free (`seat/seat-drain.ts`). No other seat has anything that delivers from the queue.
 */
export const LIVE_SEATS: readonly string[] = Object.freeze(["liaison"]);
