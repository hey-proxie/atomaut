/** A pull request or a row of the owner tests, as the fixtures build it: its fields by name. */
export type Fixture = Record<string, unknown>;
/** A named check on the orders a tick makes, each one given the order. */
export type OrderCheck<T> = { name: string; check: (order: T) => void };
/** A closed-row route: its open rows, the numbers it closes, and the check on its order. */
export type ClosedRowRoute<T> = OrderCheck<T> & { openRows: Fixture[]; closes?: number[] };
/** A branch route: its branch, its open rows, and the check on its order. */
export type BranchRoute<T> = OrderCheck<T> & { headRefName: string; openRows: Fixture[] };
/** A named check on an order, given the orders the others were made with. */
export type SuffixCheck<T> = { name: string; check: (order: T, rest: T[]) => void };
