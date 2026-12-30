import type { Match } from "../../search-model.types.ts";

/** The props of a row's key and title: the match and the words to highlight. */
export type RowLineProps = Readonly<{ match: Match; query: string }>;
