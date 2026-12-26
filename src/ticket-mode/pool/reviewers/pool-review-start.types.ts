// @ts-check

import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";

/** The options of a run that ended on a green or red head, as the review-start tests give them. */
export type EndedRunGiven = { settled?: boolean; feedback?: Partial<PullFeedback>; withRun?: boolean };
