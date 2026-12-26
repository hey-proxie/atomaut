import type { ApprovedPull } from "../queue/run-log.types.ts";

/** A head whose blocked review a line asks its worker to mend, with the paperwork gaps the line lists, none for a block of the acceptance itself. */
export type Mend = Readonly<{ url: string; head: string; misses?: readonly string[] }>;

/** The heads the lines of a reviewer's word ask about: those with requested changes (`requested`), and those with a block to mend (`mends`). */
export type ReviewerAsks = { requested: ApprovedPull[]; mends: Mend[] };

/** The line that asks for a block to be mended, and the head it asks about; both empty when nothing is to be asked. */
export type AcceptanceAsk = Readonly<{ lines: string[]; mends: Mend[] }>;

/** What the lines of a queued round ask, as it is marked. */
export type Asked = Readonly<{ requested: readonly ApprovedPull[]; mends: readonly Mend[] }>;
