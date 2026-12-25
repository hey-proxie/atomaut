import type { Authorities, PruneReport, PruneDependencies } from "./index.types.ts";
import type { RemovalBudget } from "./run-options.ts";

/** What one path's turn is given: the temp root, the authorities, the budget, the report and the options. */
export type SweepGiven = { tmpRoot: string; authorities: Authorities; budget: RemovalBudget; report: PruneReport; deps: PruneDependencies; };
