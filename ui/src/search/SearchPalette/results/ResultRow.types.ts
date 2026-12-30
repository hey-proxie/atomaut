import type { Match } from "../../search-model.types.ts";
import type { RowContext } from "../../SearchPalette.types.ts";

/** The props of one match row: the match, its place in the list, whether it is active, and what every row needs. */
export type ResultRowProps = Readonly<{ match: Match; index: number; active: boolean; context: RowContext }>;
