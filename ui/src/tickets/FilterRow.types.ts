import type { FilterState, ListView } from "./use-tickets-page.ts";

/** The props of the filter row: the filter state and the list view it filters. */
export type FilterRowProps = Readonly<{ filters: FilterState; list: ListView }>;
