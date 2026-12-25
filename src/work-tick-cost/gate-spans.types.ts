/** The types of gate-spans.test.ts and gate-spans.e2e.test.ts. */

/** A span read off a tick's output, by its name. */
export type NamedSpan = { name: string };

/** A span read off a tick's output, by its wall time. */
export type TimedSpan = { wallMs: number };

/** A value that holds the orders a gate printed. */
export type OrdersValue = { orders: number[] };

/** Writes a tick's directory before the tick runs. */
export type TickPreparer = (directory: string) => void;
