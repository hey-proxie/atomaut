/**
 * The types of `trace-cost.test.ts`: a row of the price table, a subject of events, and the options of a stored turn.
 */

/** A row of the price table, matched by the prefix a model's name starts with. */
export type PriceEntry = { prefix: any; };

/** The rows and pull requests whose events a test reads. */
export type EventSubject = { rows: number[]; prs: number[]; };

/** The options of a turn stored in a test: its id, its model, its price, and the fields it adds. */
export type StoredTurnOptions = { id: string; model: string; costUsd: number | null; extra?: object; };

/** The output count of a row, which a test changes for a while. */
export type OutputRow = { output: number };

/** An act a test runs while the output price of a row is set. */
export type OutputPriceAct = () => void;
