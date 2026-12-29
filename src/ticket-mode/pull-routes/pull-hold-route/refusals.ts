/** How the hold and release routes say a refusal, that nothing was done, and a commit. */

import type { Answer } from "../index.types.ts";

export const NOTHING_DONE = "nothing was done";

export const refuse = (status: number, error: string): Answer => [status, { error }];

export const short = (sha: string): string => sha.slice(0, 7);
