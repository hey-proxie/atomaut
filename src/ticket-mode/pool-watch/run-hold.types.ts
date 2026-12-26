import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { SpentAllowance } from "../../accounts/account-limit-message.types.ts";

/** Whether a running run's watch ends here, and whether it is held out of Claude allowance. */
export type RunPause = { done: boolean; outOfAllowance: boolean };

/** What holdSpentAllowance reads of a run that spent its allowance. */
export type HoldSpentInput = { entry: Entry; current: Entry; seen: string; spent: SpentAllowance };
