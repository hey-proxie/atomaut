// @ts-check
import type { AfterWriting } from "../queue/queue-after-writing.types.ts";
import type { Entry, Queue, WriterPhase, WriterRun, WriterTicket } from "../queue/queue-entries-and-outcomes.ts";

/** Whether a run fits the host, asked once for a run that everything else lets start. */
export type FitCheck = (entry: Entry) => boolean;

/** What the start of the queue is given: the host's load and cores, the pool's clock when it gives one, and whether a run fits the host. */
export type StartGiven = { load: number; cores: number; now?: number; fits?: FitCheck };

/** What a walk of the start order is given: how many slots it may fill, the pool's clock, whether a run fits the host, and `only` which runs they are offered to, when not to all. */
export type WalkReading = Readonly<{ free: number; now?: number; fits: FitCheck; only?: (entry: Entry) => boolean }>;

/** What marks the runs a pass starts above the limit (HEY-679): nothing for those it starts in a free place. */
export type LimitMark = Pick<Entry, "aboveLimit">;

/** A walk of a board with every place taken, and the mark its runs start with. */
export type FullBoardWalk = StartWalk & Readonly<{ mark: LimitMark }>;

/** What a walk came to: the runs that take a slot, in start order, those that only `kept` one, the queued runs nothing holds for a reason of their own (the ready ones), the tickets with a run `stacked` on them, and the overlap stack of each run that starts on one, by key. */
export type StartWalk = Readonly<{ walked: readonly Entry[]; kept: ReadonlySet<Entry>; ready: ReadonlySet<Entry>; stacked: ReadonlySet<string>; stacks: ReadonlyMap<string, Entry["overlapStack"]> }>;

/** What slots are offered from: the queue, the clock, and which queued runs `kept` a slot or are ready, as {@link walkStarts} says. */
export type Offering = Readonly<{ queue: Queue; now?: number; kept: ReadonlySet<Entry>; ready: ReadonlySet<Entry> }>;

/**
 * The state of one offer of the free slots: what it is offered from, what it has taken, what it has kept back, by run and by key, and the runs of the rounds it keeps room for (`roomFor`, HEY-450).
 * The last of `holderLists` is what an overlap is checked against: the queue, with each run taken counted as starting. Each run taken adds a new list and changes none, since answers are remembered by the list (HEY-716).
 */
export type Offer = Readonly<{ queue: Queue; now?: number; free: number; fits: FitCheck; kept: ReadonlySet<Entry>; ready: ReadonlySet<Entry>; awaited: boolean;
  runs: Set<string>; unfit: Set<string>; roomFor: Set<string>; walked: Entry[]; stacks: Map<string, Entry["overlapStack"]> }>
  & { holderLists: (readonly Entry[])[] };

/** A queue as a board saved it: an older one's writer runs may hold fields this board no longer writes. */
export type SavedQueue = Partial<Omit<Queue, "writers">> & Readonly<{ writers?: readonly LegacyRun[] }>;

/** A draft as an older board wrote it: only the fields this reading needs, with the statuses an older board had. */
export type LegacyDraft = Readonly<{ file: string; status: "creating" | "created" | "failed" | "pending" | "discarded";
  created?: Readonly<{ key: string; url: string; inPick?: boolean }> }>;

/** A writer run as an older board wrote it: a grill run may be `waiting` on its question, and its drafts may be for review or being made. */
export type LegacyRun = Omit<WriterRun, "tickets" | "phase" | "placement"> & Readonly<{ phase: WriterPhase | "waiting" | "creating"; tickets?: readonly WriterTicket[]; placement?: WriterRun["placement"];
  drafts?: readonly LegacyDraft[]; rejected?: readonly unknown[] }>;

/** A change made to a writer run, from what it is to what it becomes. */
export type WriterChange = (run: WriterRun) => WriterRun;

/** The allowance's message text and the time it is spent until. */
export type SpentAllowance = Readonly<{ text: string; until: number }>;

/** The workspace and pane a writer run's agent is in. */
export type WriterPlace = { workspace: string; pane: string };

/** The question a grill run's agent asks the person, and the pool's clock. */
export type WriterWaitingGiven = { question: string; now: number };

/** The tickets a writer run ended with, why it failed when it did, and how its tickets were queued, with the pool's clock. */
export type WriterEndedGiven = { ended: Readonly<{ tickets: readonly WriterTicket[]; failure?: string; afterWriting?: AfterWriting }>; now: number };

/** Why a writer run failed, with the pool's clock. */
export type WriterFailedGiven = { failure: string; now: number };

/** The pool's clock, and the tickets a stopped writer run made with the problem its stop met, if any. */
export type WriterStoppedGiven = { now: number; stopped?: Readonly<{ tickets: readonly WriterTicket[]; problem: string | null }> };
