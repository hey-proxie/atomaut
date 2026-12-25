// @ts-check
import type { ReadConnection } from "./reconnect.types.ts";

/** How long after a successful read the next one is made. */
export const POLL_MS = 5_000;

/** The wait after the first failure in a row, which doubles with each further one up to `MAX_BACKOFF_MS`. */
export const MIN_BACKOFF_MS = 2_000;
export const MAX_BACKOFF_MS = 60_000;

/**
 * The wait before the next read: `POLL_MS` after a success (no failures in a row), else 2s, 4s, 8s ... capped at 60s. PURE.
 * @param failuresInARow the reads that failed one after another, 0 after a success
 */
export function nextDelay(failuresInARow: number): number {
  if (failuresInARow <= 0) return POLL_MS;
  return Math.min(MIN_BACKOFF_MS * 2 ** (failuresInARow - 1), MAX_BACKOFF_MS);
}

/** How every one of `ticket:ui`'s three "cannot reach" answers for a connection begins (`remote-proxy.ts`'s `proxy`). */
export const CANNOT_REACH = "cannot reach ";

const NO_ANSWER = 0;
const BAD_GATEWAY = 502;
const SERVICE_UNAVAILABLE = 503;

/**
 * Whether a failed read looks like the instance, or the service in front of it, restarting: no answer at all (`status` 0: connection refused or a network error), or a 502 or
 * 503 from a proxy. An SSH remote its proxy cannot reach is {@link isUnreachable} instead, its own state. Anything else is an error the server answered with. PURE.
 * An auto-update restarts the instance and its service for 10 to 30 s, so a read that fails in that window is a restart, not an answer, and the board shows no red for it.
 * @param connection the connection the read went to, null when there is none
 * @param status the HTTP status of the failed read, 0 when no answer came
 * @param refusal the text the failed read was answered with
 */
export function isRestartLike(connection: ReadConnection | null, status: number, refusal: string): boolean {
  if (isUnreachable(connection, status, refusal)) return false;
  return [NO_ANSWER, BAD_GATEWAY, SERVICE_UNAVAILABLE].includes(status);
}

/**
 * Whether a failure means an SSH remote connection's proxy could not reach it. A local or https connection that fails is not this, and nor is a reached
 * instance that answered something that is not JSON, which the proxy also answers with 502 but does not word as "cannot reach". PURE.
 * @param connection the connection the read went to, null when there is none
 * @param status the HTTP status of the failed read, 0 when no answer came
 * @param refusal the text the failed read was answered with
 */
export function isUnreachable(connection: ReadConnection | null, status: number, refusal: string): boolean {
  return connection?.kind === "ssh" && status === BAD_GATEWAY && refusal.startsWith(CANNOT_REACH);
}
