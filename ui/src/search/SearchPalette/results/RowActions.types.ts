import type { Match } from "../../search-model.types.ts";
import type { RowContext } from "../../SearchPalette.types.ts";

/** The props of a row's actions: the match, the tab index of the actions, and what every row needs. */
export type RowActionsProps = Readonly<{ match: Match; tabIndex: number; context: RowContext }>;
