import type { ViewEntry } from "./view-types-and-filters.ts";

/** What a run's card says: the line it shows and the worker's question kept one click away, each or null. */
export type ReasonResult = Readonly<{ line: string | null; question: string | null }>;

/** The line a Needs-you card says first, with the worker's question kept one click away, or null for it. */
export type NeedsYouLine = Readonly<{ line: string; question: string | null }>;

/** The filter that drops a card line already shown on the card, so the same words are not said twice. */
export type OnceFilter = (text: string | null) => string | null;

/** What the card's reason reads of a run beyond the run itself: the worker's question, and the filter that drops repeated lines. */
export type ReasonFrame = Readonly<{ entry: ViewEntry; asked: string | null; once: OnceFilter }>;
