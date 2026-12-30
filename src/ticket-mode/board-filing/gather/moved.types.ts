import type { BoardSignal } from "../../board-signals/store.ts";
import type { OwningBoardDependencies } from "../../repo-holds/owning-board.ts";
import type { CoveredElsewhere } from "../../repo-holds/owning-board.types.ts";
import type { Elsewhere } from "../../repo-holds/repository-owner.types.ts";
import type { Severity } from "../drain-order.types.ts";
import type { HeldMeta } from "../held/held.types.ts";
import type { FilingLedger } from "../ledger.types.ts";

/**
 * A filing about a moved repository: its id in the ledger, the run whose worker found it (null for the board's own detector item, HEY-217), its title, and the text it is filed with. `item` is set for a detector item, with its kind and target for the words it is held in; `unconfirmed` is what was said of an earlier send of it that got no answer. `since` is when it began to wait, and `severity` what its worker marked it.
 */
export type MovedFiling = Readonly<{ id: string; runKey: string | null; title: string; filing: Readonly<{ title: string; description: string; who: string }>; item?: Readonly<{ kind: string; target: string; repository: string | null }>; unconfirmed?: string; since: number; severity?: Severity }>;

/** A finding bound for another board: what is filed, and the repository it is about. */
export type Bound<Filed extends MovedFiling = MovedFiling> = Readonly<{ moved: Elsewhere; finding: Filed }>;

/** The findings of one defect that are sent as one filing, the one that stands for them first. */
export type BoundGroup = readonly [Bound, ...Bound[]];

/** The one filing sent for a {@link BoundGroup}. `foundBy` is the runs that found it, and is given when the owning board may join it to a ticket whose title is only like it (HEY-420). */
export type Sent = Readonly<MovedFiling["filing"] & { foundBy?: readonly string[] }>;

/** What the filing acts on: the owning board, and the pass's log, held signals, refusals, ledger and time. */
export type MovedPass = Readonly<{
  owning: OwningBoardDependencies;
  say: (line: string) => void;
  hold: (id: string, held: Pick<BoardSignal, "key" | "since" | "reason" | "act">, meta: HeldMeta) => void;
  notFiled: (id: string, why: string) => void;
  record: (change: (ledger: FilingLedger) => FilingLedger) => void;
  at: number;
}>;

/** A finding a moved repository covers: its id, the repository it moved to, and the ticket that covers it. */
export type CoveredFiling = Readonly<{ id: string; moved: Elsewhere; covering: CoveredElsewhere }>;
