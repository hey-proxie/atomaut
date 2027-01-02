import type { Blocker, PullState, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What the tracker said of a ticket off the board: the ticket (null when it has none by that key), its blockers, the pull requests it links, and the other instance that holds it, or null. */
export type TicketFacts = Readonly<{ ticket: Ticket | null; blockers: readonly Blocker[]; pulls: Readonly<Record<string, PullState>>; heldBy: string | null }>;

/** What the walk reads: the queue, what the tracker said of tickets off the board, and the instance's ticket label (null when it names none). */
export type Board = Readonly<{ queue: Queue; facts: ReadonlyMap<string, TicketFacts>; label: string | null }>;

/** A wait of one ticket on another: `blocks` when the tracker holds it as "`key` blocks the waiter", with the blocker's state type and name as the waiter's list last read them. */
export type Edge = Readonly<{ key: string; blocks: boolean; state?: string; status?: string }>;

/** Why nothing works on a ticket, and the call that starts it, or null when nothing can; `missing` when the tracker has no ticket by its key. */
export type Death = Readonly<{ why: string; start: string | null; missing?: true }>;

/** Where a ticket stands in the walk: alive, unknown, followed on through its next waits, or dead for a reason. */
export type Verdict = Readonly<{ kind: "alive" | "unknown" } | { kind: "follow"; next: readonly Edge[] } | ({ kind: "dead" } & Death)>;

/** How the walk came to a ticket that has a run: the wait that reached it, and the other tickets its run's worker declared a wait on, if any. */
export type Reached = Readonly<{ edge: Edge; declared: readonly string[] | undefined }>;

/** A waiting ticket a root holds, with the ticket it goes through to it, or null when it waits on it directly. */
export type Held = Readonly<{ key: string; through: string | null }>;

/** Something that holds waiting tickets and that nobody is working on: the ticket's key (a loop's smallest), every waiting ticket held, and why with the call that ends it. */
export type Root = Readonly<{ key: string; held: readonly Held[]; reason: string; act: string }>;

/** What a walk found: the roots, the tickets off the board it reached (whose facts it wants), and the tickets it could not judge. */
export type Walk = Readonly<{ roots: readonly Root[]; offBoard: ReadonlySet<string>; unknown: ReadonlySet<string> }>;

/** Where the tickets of a walk are: those whose running worker declared a wait, and those reached that have no run. */
export type Whereabouts = Readonly<{ atWork: ReadonlySet<string>; offBoard: ReadonlySet<string> }>;

/** The tickets reached: each one's verdict, in the order they were reached. */
export type Graph = Map<string, Verdict>;

/** The walk's record while it reaches tickets: the tickets judged so far, those of them off the board, and the waits the running workers declared. */
export type ReachState = Readonly<{ graph: Graph; offBoard: Set<string>; declared: ReadonlyMap<string, readonly string[]> }>;

/** One case of the no-item test: the runs beside the waiter and what the tracker said of the blocker, when it is off the board. */
export type NoItemCase = Readonly<{ runs?: Entry[]; off?: TicketFacts }>;

/** One case of the starts-again test: a finished blocker's run and the call that starts it again, as a pattern. */
export type StartCase = Readonly<{ run: Entry; start: RegExp }>;

/** A set of tickets nobody moves: one dead ticket, or the members of a loop, the smallest key first. */
export type Stuck = Readonly<{ members: readonly string[]; death?: Death }>;
