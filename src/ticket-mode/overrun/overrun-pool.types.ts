import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";

/** The known head, standing feedback and usual durations a pool test starts from. */
export type OverrunSetup = { known?: CheckHead; standing?: Partial<PullFeedback>; usual?: readonly number[] };
