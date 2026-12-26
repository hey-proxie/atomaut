import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";

/** What the board's snapshot reads of the world beyond its rows. */
export type FakeSnapshot = {
  /** The project: its id, and the option names of its Status field (`null`: the page does not carry the field). */
  project: { id: string; statusOptions: string[] | null };
  /** The ids of the draft items on the board: items with no issue behind them, which the items connection carries with `content: null`. */
  drafts: string[];
  /** The numbers of rows that are on the board (`onBoard`) though the project's items connection has not enumerated them yet; one issue's own item read finds them. */
  notEnumerated: number[];
};

/** The operations of the board's item reads over the world. */
export type SnapshotOperations = Pick<CodeHostRows, "boardItemsPageOf" | "touchedItemTextOf">;
