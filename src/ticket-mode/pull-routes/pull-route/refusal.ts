// @ts-check
/** A pull request route's refusal: the status and the sentence. */

import type { Answer } from "../index.types.ts";

export const refuse = (status: number, error: string): Answer => [status, { error }];
