import type { OutcomeGroup, OutcomesView } from "../api/types.ts";
import type { Choice, Column, Table, TableField } from "./outcomes-model.types.ts";

/** The props of one figure cell: its group, its column, when it was priced, whether it is chosen, and what chooses it. */
export type FigureProps = Readonly<{ group: OutcomeGroup; column: Column; pricedAt: string; chosen: boolean; onChoose: () => void }>;

/** The props of one table of groups. */
export type TableProps = Readonly<{ view: OutcomesView; table: Table; choice: Choice | null; onChoose: (choice: Choice) => void }>;

/** The props of the grid of a table: its outcomes, the field it reads, its group heading, the chosen figure, and what chooses one. */
export type OutcomeGridProps = Readonly<{ view: OutcomesView; field: TableField; groupHeading: Table["groupHeading"]; choice: Choice | null; onChoose: (choice: Choice) => void }>;

/** The props of the head of a grid: the heading of its group column. */
export type OutcomeHeadProps = Readonly<{ groupHeading: Table["groupHeading"] }>;

/** The props of the body of a grid. */
export type OutcomeBodyProps = Readonly<{ view: OutcomesView; field: TableField; choice: Choice | null; onChoose: (choice: Choice) => void }>;

/** The props of one row of a grid: a group, with its figures. */
export type OutcomeRowProps = Readonly<{ view: OutcomesView; field: TableField; group: OutcomeGroup; choice: Choice | null; onChoose: (choice: Choice) => void }>;
