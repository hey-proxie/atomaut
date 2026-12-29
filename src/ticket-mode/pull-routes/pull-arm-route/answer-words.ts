// @ts-check
/** How the arm route says a refusal, that nothing was done, a commit and a list of checks. */

import type { Answer } from "../index.types.ts";
import type { NamedItem } from "./answer-words.types.ts";

export const NOTHING_DONE = "nothing was recorded or dispatched";

export const refuse = (status: number, error: string): Answer => [status, { error }];

export const short = (sha: string): string => sha.slice(0, 7);

export const names = (items: readonly NamedItem[]): string => items.map(({ name }) => name).join(", ");
