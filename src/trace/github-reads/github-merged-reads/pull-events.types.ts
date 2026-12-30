/**
 * The types of `pull-events.ts`.
 */

import type { Gh } from "../github-events.types.ts";

/** The inputs of reading one pull request's events, with its repository as it is named. */
export type PullEventsInput = { pull: { number: number; repo: string; }; rowRepo: string; gh: Gh; };
