import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../../plugins/has-features.types.ts";
import type { ClosedAt } from "../../tracker-upkeep/state.types.ts";

/** What a search says of a target: a ticket covers it (`alike` when it only says the same in other words, by a like title or the same place, `same-defect.ts`), none does, or the tracker could not be asked, which is an unknown and files nothing. */
export type Covering = Readonly<{ state: "covered"; key: string; alike?: true } | { state: "clear" } | { state: "unknown" }>;

/** What a search looks for: a text a ticket names whole, which of the open tickets found is `alike` when none does, and the words searched `again` for one when the first search has none. A plain text is looked for whole only. */
export type Sought = Readonly<{ text: string; alike?: (open: readonly Ticket[]) => string | null | Promise<string | null>; again?: Readonly<{ words: readonly string[]; alike: (open: readonly Ticket[]) => Promise<string | null> }> }>;

/** A tracker that can search. */
export type Searching = Offering<TicketSource, "search">;

/** The tracker a pass searches, the pass's time (ms), and when each ticket the board archived lately had closed (HEY-293), which the tracker's closed list leaves out. */
export type Tracker = Readonly<{ source: Searching; at: number; recentlyArchived?: () => ClosedAt }>;

/** Says one line of the pass's log. */
export type SayLine = (line: string) => void;
