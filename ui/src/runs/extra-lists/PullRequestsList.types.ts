import type { ViewEntry } from "../../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import type { unlistedPulls } from "../../../../src/ticket-mode/queue-view/board-view.ts";

/** The props of the pull requests list: the board's entries, the review text for each pull request, and the run log when there is one. */
export type PullRequestsListProps = Readonly<{ entries: readonly ViewEntry[]; reviews: Readonly<Record<string, string>>; runLog?: Parameters<typeof unlistedPulls>[2] }>;

/** The props of one pull request row: the pull request it draws. */
export type PullRowProps = Readonly<{ pull: ReturnType<typeof unlistedPulls>[number] }>;
