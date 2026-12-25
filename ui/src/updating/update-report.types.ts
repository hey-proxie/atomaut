import type { PageReport } from "../../../src/ticket-mode/page-reports/page-reports.types.ts";
import type { Page } from "../shell/routes.types.ts";

/** An Updating the page is watching: its id, the move it shows, when it began, and when it became Slow (null while it has not). */
export type Witness = Readonly<{ id: string; from: string; to: string; updatingAt: number; slowAt: number | null }>;

/** What the page has seen of the update it is in: nothing, an Updating it watches, or a Back it has already reported (Back stays on screen until the page reloads, and is reported once). */
export type Watch = Readonly<{ kind: "idle" }> | (Witness & Readonly<{ kind: "updating" }>) | Readonly<{ kind: "reported" }>;

/** A function that makes a new id. */
export type IdMaker = () => string;

/** One look at the page's update view: the page and the connection it shows, a way to make an id, and the time `at` it was looked at. */
export type Sighting = Readonly<{ page: Page; connection: string; newId: IdMaker; at: number }>;

/** What a view comes to: what the page watches now, and the report this view completes, or null. */
export type Watched = Readonly<{ watch: Watch; report: PageReport | null }>;

/** What watching `views` comes to: the watch at the end, every report made on the way (null where a view made none), and the last report made. */
export type Seen = Readonly<{ watch: Watch; reports: readonly Watched["report"][]; report: Watched["report"] }>;
