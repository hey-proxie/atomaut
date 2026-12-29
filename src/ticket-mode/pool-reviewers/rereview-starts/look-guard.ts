// @ts-check
/** A pull request is looked at by one sweep at a time. */
import { holdWhileRunning, startAfter } from "../../../lib/running-work.ts";
import { claimWaitsHeardBy } from "../../outside-calls/claim-retry.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { LookMaker } from "./look-guard.types.ts";

/** The looks under way, by pull request: a pull request is looked at by one sweep at a time (A11-356). */
const LOOKING = new WeakMap<PoolContext, Map<string, Promise<unknown>>>();

/** Lets a sweep that listens for `url` in the pool `context` go on when the look about to be made has to queue behind the one under way at `key`, which may be waiting for a claim (HEY-337). */
export function leaveIfTaken(context: PoolContext, url: string, key: string): void {
  if (LOOKING.get(context)?.has(key) === true) claimWaitsHeardBy(context, url)?.();
}

/**
 * Runs `look` after the look under way at `url`, if there is one, and says whether it had to wait. A look reads the pull request, decides whether to start a reviewer and records the start, with reads between those steps, and the feedback sweep, the
 * sweep of every open pull request and the early start of green heads each make it on a timer of their own: two at once would both pass the guards (a head with no reviewer, a block no re-review answered yet) and start a reviewer each, the second closing the first's workspace.
 * A look that waited does not use the state its caller read before: it was read before the look it waited for.
 * @param context the pool
 * @param url the pull request's address
 * @param look the look to make, told whether it waited
 */
export function oneLookAtATime<T>(context: PoolContext, url: string, look: LookMaker<T>): Promise<T> {

  const looking = LOOKING.get(context) ?? new Map<string, Promise<unknown>>();
  LOOKING.set(context, looking);
  const earlier = looking.get(url);
  return holdWhileRunning(looking, url, earlier === undefined ? look(false) : startAfter(earlier, () => look(true)));
}
