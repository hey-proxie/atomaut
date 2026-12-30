/** What became of an order, as `prompt:session`'s exit status says it. */

/**
 * `1` the order was NOT SENT -- nothing holds it and nothing will retry it; `2` it was not delivered now and
 * IS QUEUED, for the chat listener to deliver.
 *
 * ONLY A SEAT OF {@link LIVE_SEATS} IS QUEUED FOR, because the listener's drain is the one thing that delivers from the
 * queue. An order to any other seat that cannot take it now is refused with `1`, which is the only code that means
 * somebody has to send something again.
 */
export const EXIT = { OK: 0, REFUSED: 1, QUEUED: 2 };
