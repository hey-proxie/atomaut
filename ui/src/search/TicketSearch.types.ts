import type { Page } from "../shell/routes.types.ts";

/** The props of the sidebar's search: the page shown, over which the palette opens. */
export type TicketSearchProps = Readonly<{ page: Page }>;

/** What the search's controls draw from: the page, whether the palette is open, and how it opens and closes. */
export type SearchControls = Readonly<{ page: Page; open: boolean; show: () => void; close: () => void }>;
