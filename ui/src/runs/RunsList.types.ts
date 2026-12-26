import type { Paged, RowContext } from "./index.types.ts";

/** The props of the runs list: the page's groups of runs, what each row needs, and what Load more does. */
export type RunsListProps = Readonly<{ page: Paged; context: RowContext; onMore: () => void }>;

/** The props of one group of runs: its heading and its runs. */
export type RunsGroupProps = Readonly<{ group: Paged["groups"][number]; context: RowContext }>;

/** The props of the runs list's footer: the page's groups of runs, and what Load more does. */
export type RunsFooterProps = Readonly<{ page: Paged; onMore: () => void }>;
