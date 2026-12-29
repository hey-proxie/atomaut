/** How a single-ticket planning run ends when the tracker refused or failed the attach of its plan (`attachFailed` in `plan-attach.ts`). */
export const ATTACH_FAILED = "the plan could not be attached";
/** How a planning run ends on a tracker that takes no plans. */
export const NO_PLANS = "this tracker takes no plans";
/** What the card of a held plan that states a conflict with a person's decision ends on (HEY-589). */
export const RETRY_ATTACHES = "Once a Decision on the ticket accepts it, `retry` attaches this plan";
