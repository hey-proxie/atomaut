import type { TicketView } from "../../api/types.ts";
import type { SectionsContext } from "./Sections.types.ts";
import type { WorkspaceSearch } from "./use-workspace-search.types.ts";

/** The props of the search's matches the list does not hold: what the search found, the tickets the list holds, and the sections' settings. */
export type SearchResultsProps = Readonly<{ search: WorkspaceSearch; listed: readonly TicketView[]; context: SectionsContext }>;

/** The props of the section of matches elsewhere in the tracker: the matches, and the sections' settings. */
export type ElsewhereSectionProps = Readonly<{ outside: readonly TicketView[]; context: SectionsContext }>;
