import type { COLUMNS, TABLES } from "./outcomes-model.ts";

/** One table of the page. */
export type Table = (typeof TABLES)[number];

/** The field of the outcomes a table reads. */
export type TableField = (typeof TABLES)[number]["field"];

/** A column of a table, after the group's name. */
export type Column = (typeof COLUMNS)[number];

/** One figure: what it says, what it says in full (its tooltip and accessible name), and the runs behind it (empty for a dash, which links to none).
 * A rate's runs are the runs it is out of, so a person sees the runs that met it beside those that did not.
 */
export type Figure = Readonly<{ text: string; full: string; runs: readonly string[] }>;

/** Which figure a person chose: the table, the group's key and the column. */
export type Choice = Readonly<{ table: TableField; key: string; column: Column }>;
