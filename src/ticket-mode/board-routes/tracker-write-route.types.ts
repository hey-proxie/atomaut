import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { LinkKind, Priority } from "../../plugins/contracts/tracker-records.ts";
import type { FiledTicket } from "../../plugins/contracts/tracker-records.types.ts";
import type { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { BlockersUnread, LinkWrite } from "../queue/waits/queue-start-reads.types.ts";
import type { ElsewhereFiling, OwnerAnswer } from "../repo-holds/owning-board.types.ts";
import type { ClosedAt } from "../tracker-upkeep/state.types.ts";
import type { Answer, Body } from "./index.types.ts";

/**
 * What the routes write through, and the clock a Decisions entry is dated by. `noteRefused` is told the tracker's words when it refuses a new ticket for its plan's limit, and `noteFiled` when it files one (A11-535), so
 * the board reports a full tracker at once and stops once it takes tickets again; a board that reports none passes neither. Each answers null once recorded, else the sentence why not, which the answer carries: the
 * answer is still the tracker's. `say` is where a search for a covering ticket logs that it failed (HEY-218), a no-op when absent. `recentlyArchived` is when the tickets the board archived lately had closed (HEY-293), which still cover a filing. `movedRepo` (HEY-138) says where the repository of a clone went when the board holds it for that, and `fileElsewhere` files on the board that owns it there; a caller
 */
export type TrackerWriteDependencies = Readonly<{
  source: TicketSource; now: () => number; noteRefused?: (message: string) => string | null; noteFiled?: () => string | null;
  movedRepo?: (repository: string) => Readonly<{ movedTo: string }> | undefined;
  say?: (line: string) => void;
  recentlyArchived?: () => ClosedAt;
  fileElsewhere?: (movedTo: string, filing: ElsewhereFiling) => Promise<OwnerAnswer>;
  /** The board's state directory and queue, which a filing that names held `findings` reads (HEY-674); absent on a board that keeps none. */
  stateDir?: string;
  queue?: () => Queue;
  unlinked?: (blocker: string, waiter: string) => void;
  /** A `blocks` link was made or removed on the tracker (HEY-588): answers why the board could not read the blocked ticket's blockers again, or null. It never rejects. */
  linkWritten?: (write: LinkWrite) => Promise<BlockersUnread | null>;
  /** A comment was posted on `key` by hand: the tracker has the ticket, so the board posts on it again if it had given up (HEY-272). */
  commented?: (key: string) => void;
  /** `key` was moved to another state by hand: what the board last read of the ticket is out of date (HEY-206). */
  moved?: (key: string) => void;
}>;

/** {@link TrackerWriteDependencies} whose tracker can post a comment. */
export type CommentingDependencies = TrackerWriteDependencies & Readonly<{ source: Offering<TicketSource, "comment"> }>;

/** {@link TrackerWriteDependencies} whose tracker can remove a relation. */
export type UnlinkingDependencies = TrackerWriteDependencies & Readonly<{ source: Offering<TicketSource, "unlink"> }>;

/** {@link TrackerWriteDependencies} whose tracker can move a ticket to a named state. */
export type MovingDependencies = TrackerWriteDependencies & Readonly<{ source: Offering<TicketSource, "setState"> }>;

/** {@link TrackerWriteDependencies} whose tracker can file a ticket. */
export type CreatingDependencies = TrackerWriteDependencies & Readonly<{ source: Offering<TicketSource, "createTicket"> }>;

/** {@link TrackerWriteDependencies} whose tracker can search. */
export type SearchingDependencies = TrackerWriteDependencies & Readonly<{ source: Offering<TicketSource, "search"> }>;

/** A request to the tracker write routes: its method, its path and its parsed body. */
export type TrackerWriteRequest = Readonly<{ method: string; path: string; body: Body }>;

/** What {@link fileWith} files: the ticket's fields, and the Decisions entry its description is created with (`decision` is the entry's text, `who` the name it is recorded under). */
export type TicketFiling = Readonly<{ title: string; description: string; priority: Priority; parent: string | null; who: string; decision: string; sameAs?: SameTicket }>;

/** How a repeat knows the ticket of a filing whose description may have grown since (HEY-674): it starts with `start` and holds `holds`. */
export type SameTicket = Readonly<{ start: string; holds: string }>;

/** A clone whose repository moved: the clone's name, and the board that holds the repository now. */
export type MovedClone = Readonly<{ repo: string; movedTo: string }>;

/** The other ticket a link or an unlink names, and the kind of the relation. */
export type RelationTarget = Readonly<{ other: string; kind: LinkKind }>;

/** The two tickets of a relation: the one the request is for (`key`) and the `other` one. */
export type RelationPair = Readonly<{ key: string; other: string }>;

/** {@link TrackerWriteDependencies} whose tracker can relate tickets. */
export type RelatingDependencies = TrackerWriteDependencies & Readonly<{ source: Offering<TicketSource, "link"> }>;

/** A relation to make or to remove: the two tickets and the kind of the relation. */
export type RelationChange = Readonly<{ key: string; other: string; kind: LinkKind }>;

/** How a relation reads in a Decisions entry: with the board's mark (`marked`), and without it (`plain`). */
export type RelationWords = Readonly<{ marked: string; plain: string }>;

/** A write that is recorded as a Decisions entry first, and then made on the tracker. */
export type DecidedWrite = Readonly<{ dependencies: TrackerWriteDependencies; key: string; decision: Readonly<{ text: string; who?: string }>; act: () => Promise<Record<string, unknown>>; refused: string }>;

/** A write made on the tracker once its Decisions entry is recorded, under the entry's `heading`. */
export type ActedWrite = Readonly<{ key: string; heading: string; act: () => Promise<Record<string, unknown>>; refused: string }>;

/** The heading of a Decisions entry, as the recording of it answers. */
export type RecordedDecision = Readonly<{ heading: string }>;

/** A repeat of a comment that may have landed: the comment's words, since when it was first asked, and the answer when it cannot be checked. */
export type RepeatedComment = Readonly<{ body: string; since: number; unknown: Answer }>;

/** A repeat of a filing that may have landed: since when it was first asked, and the answer when it cannot be searched. */
export type RepeatedFiling = Readonly<{ since: number; unsearched: Answer }>;

/** The `who` a request names, when it names one. */
export type WhoField = Readonly<{ who?: string }>;

/** A ticket the tracker filed, with the title it was filed under. */
export type TitledTicket = FiledTicket & Readonly<{ title: string }>;

/** A refused write's body: the sentence that says why it was refused. */
export type ErrorBody = Readonly<{ error: string }>;

/** A ticket's answer that names its team. */
export type TeamBody = Readonly<{ team: string }>;

/** A relation's answer that says whether it was added. */
export type AddedBody = Readonly<{ added: boolean }>;

/** A ticket's answer that names its key. */
export type KeyBody = Readonly<{ key: string }>;

/** Changes the operations of a fake tracker's source for one test. */
export type TrackerOver = (tracker: ReturnType<typeof createFakeTracker>) => Partial<TicketSource>;
