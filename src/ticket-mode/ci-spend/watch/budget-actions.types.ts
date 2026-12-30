// @ts-check
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { BudgetStepRecord } from "../store.types.ts";

/** What a sweep holds of one run while it acts on the budget: the settings it read, and whether the run is advisory. */
export type Spending = Readonly<{ entry: Entry; weighted: number; budget: number; advisory: boolean }>;

export type HoldFacts = Readonly<{ key: string; reason: string; recorded: BudgetStepRecord }>;
