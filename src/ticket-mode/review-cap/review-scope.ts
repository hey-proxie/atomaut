// @ts-check
/** What a review's scope is, and what it is held to with no lease (HEY-610, `docs/adr/0047-a-review-is-held-to-a-memory-cap.md`). */
import { BYTES_PER_GB } from "../jobserver/budget.ts";
import { REVIEWER_UNIT } from "../run-scope/cut-off-sandboxes.ts";

/** What a review's scope is held to before any lease raises it: its largest command with no lease, `tsc --noEmit`, peaked at 3.3 GB. */
export const REVIEW_BASE_BYTES = 6 * BYTES_PER_GB;

/** The scope of a pane, `<unit>-<when>.scope`, and not the scope of one of its commands, which has a cap of its own. */
const PANE_SCOPE = /^agent-org-run-[^-]+-\d+\.scope$/;

/** Whether `scope` is the scope of a review's pane. PURE. */
export const isReviewScope = (scope: string): boolean => scope.startsWith(REVIEWER_UNIT) && PANE_SCOPE.test(scope);
