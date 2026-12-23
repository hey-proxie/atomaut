/**
 * The schedule lives in `reconnect.ts`, which the board page applies too. This file re-exports it so the client's callers and tests keep this path.
 */
export { MAX_BACKOFF_MS, MIN_BACKOFF_MS, nextDelay, POLL_MS } from "../../../src/ticket-mode/board-view/reconnect.ts";
