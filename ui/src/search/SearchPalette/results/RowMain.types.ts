import type { Match } from "../../search-model.types.ts";

/** The props of a row's text: the match, the words to highlight, and the meta line, or null for none. */
export type RowMainProps = Readonly<{ match: Match; query: string; meta: string | null }>;
