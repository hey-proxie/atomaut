import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";

/** The known head, standing feedback and past durations a pool test starts from. */
export type OverrunSetup = { known?: CheckHead; standing?: Partial<PullFeedback>; past?: readonly number[] };
