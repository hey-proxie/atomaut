// @ts-check
/** Why nothing was started, and the words several answers share. */
import { log } from "../../pool/pool-state.ts";
import type { Asked } from "./retire-and-start.types.ts";

/** Nothing was started: `status` is the route's (409 the pull request or its reviewer does not allow it, 503 the code host did not answer). */
export class HandReviewRefusalError extends Error {
  override name = "HandReviewRefusalError";
  readonly status: 409 | 503;
  constructor(status: 409 | 503, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

export const shortOf = (head: string): string => head.slice(0, 8);

export const alreadyOn = (url: string, head: string): string => `a reviewer is already on ${url} at ${shortOf(head)}`;

export const STUCK_ADVICE = "if it is stuck, restart: true retires it and starts another";

/**
 * The refusal of a start the reviewer did not make, recorded in the board's log.
 *
 * @param named the pull request and head, as the log and the refusal name them
 * @param asked whether a reviewer was retired for this start
 * @param refusal why the reviewer did not start
 */
export function refusedStart(named: string, asked: Asked, refusal: string): HandReviewRefusalError {
  const why = `${asked === "start" ? "" : "the old reviewer was retired, and "}no reviewer was started: ${refusal}`;
  log(`operator: ${named}: ${why}`);
  return new HandReviewRefusalError(409, `${named}: ${why}`);
}
