import type { OutcomeRunView, OutcomesView } from "../api/types.ts";
import type { Choice } from "./outcomes-model.types.ts";

/** The props of the runs behind the chosen figure: the outcomes, the figure chosen, and the way to clear it. */
export type OutcomeRunsProps = Readonly<{ view: OutcomesView; choice: Choice | null; onClear: () => void }>;

/** The props of the runs' heading: the count, the figure chosen, and the way to clear it. */
export type RunsHeadProps = Readonly<{ count: string; choice: Choice | null; onClear: () => void }>;

/** The props of the table of runs: the outcomes, and the runs it lists. */
export type RunsTableProps = Readonly<{ view: OutcomesView; runs: readonly OutcomeRunView[] }>;

/** The props of one run's line: the run, and the time its cost is priced at. */
export type RunLineProps = Readonly<{ run: OutcomeRunView; pricedAt: string }>;

/** The props of the figure cells of one run. */
export type RunFigureCellsProps = Readonly<{ run: OutcomeRunView; pricedAt: string }>;
