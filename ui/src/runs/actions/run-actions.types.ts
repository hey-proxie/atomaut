import type { RunAction } from "../../api/types.ts";

/** One button of a row: its verb, the name the button is read by, and its title. */
export type RowAction = Readonly<{ verb: RunAction; name: string; title: string }>;
