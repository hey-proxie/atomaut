import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Text } from "../descent/subject.types.ts";
import type { Place } from "../held/place.types.ts";

/** A finding as it is compared: its title, the place it names, the runs that found it, whose own tickets never cover it, and the titles held beside it, which say how common each word is. */
export type Compared = Readonly<{ title: string; place?: Place; runKeys: readonly string[]; heldTitles: readonly string[] }>;

/** What a test's stand-in tracker answers a search for `words` with. */
export type Answers = (words: string) => unknown[];

/** What of a tracker the comment that keeps a finding's text needs. */
export type Commenting = Pick<TicketSource, "comment" | "readComments">;

/** A finding as its comment is written: its title and description, and who found it, as the filing names them. */
export type Found = Text & Readonly<{ who: string }>;
