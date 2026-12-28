import type { ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Reached } from "../../pool-settle/pool-settled-fixture.types.ts";
import type { QueueAfter } from "../../queue/queue-after-writing.types.ts";
import type { WriterForm } from "../../queue/queue-entries-and-outcomes.ts";
import type { RepostAnswer, ReviewerRef, ReviewerSettled } from "../../reviewer-port/reviewer-port.ts";
import type { PoolDependencies } from "../pool-seams.types.ts";

/** A call the fake tracker recorded: the operation, and the arguments it was given. */
export type TrackerCall = { op: string; args: unknown[] };

/** The controls of the done tracker: what `complete` and `updateTicketText` do when a test changes them. */
export type DoneControl = { hold: Promise<void> | null; refuse: string | null; note: string | null; refuseUpdate: boolean; title: string };

/** The text of a ticket an update changes: its title, when it is changed. */
export type TicketTextUpdate = { title?: string };

/** The controls of the state tracker: the message a restore is refused with, and the promise a restore waits on. */
export type RestoreControl = { refuseRestore: string | null; hold: Promise<void> | null };

/** Options for a reviewer port: the answers to its closes, retires and listed pull requests. */
export type ReviewerWithGiven = {
  closeAnswers?: ("busy" | "closed")[];
  retire?: (pr: string) => { retired: true; report: string | null } | { refusal: string };
  listedPulls?: () => string[];
};

/** What a reviewer port is made of: its log, its answers, and whether its reviewer is open. */
export type ReviewerLife = {
  log: { starts: ReviewerRef[]; closes: ReviewerRef[]; retired: string[] }; answers: ("busy" | "closed")[];
  retire: (pr: string) => { retired: true; report: string | null } | { refusal: string }; listedPulls: () => string[];
  isOpen: () => boolean; setOpen: (isOpenNow: boolean) => void;
};

/** A review's time: the head commit it is on, and the minute into the hour it is posted at. */
export type ReviewTime = { commit: string; minute: number };

/** A reviewer start the re-review tests record: the reviewer and the brief it was given. */
export type ReviewerStart = { ref: ReviewerRef; brief: ReviewBrief | undefined };

/** The controls of a re-review port: whether its reviewer is open, its turn, and the next refusal and verdict file. */
export type RereviewControl = { open: boolean; turn: ReviewerSettled; refuse: string | null; file: string | null };

/** A verdict the pool reposted: the reviewer it was posted for, and the file it was read from. */
export type PostedVerdict = { ref: ReviewerRef; file: string };

/** The answers of an unposted reviewer: what it posted, what it was prompted with, and the verdict file it has. */
export type UnpostedAnswers = { posts: PostedVerdict[]; prompts: ReviewerRef[]; answers: RepostAnswer[]; file: string | null; settled: ReviewerSettled };

/** A pool that can be asked to watch its pull requests. */
export type WatchedRun = { pool: { watchFeedback(): Promise<unknown> } };

/** A new-ticket request the writer tests make, with the fields a test may change over the defaults. */
export type WriterRequest = {
  id: string; request: string; mode: "quick" | "grill"; placement: "auto" | "manual"; form: WriterForm; team?: string; model?: string; effort?: string; ticket?: string; startedFrom?: string;
  queueAfter?: QueueAfter;
};

/** The options of a writing run: its tickets, its tracker, its clock and the board's callback that queues them. */
export type WritingGiven = { tickets?: Record<string, unknown>; tracker?: TicketSource; now?: () => number; queueWritten?: PoolDependencies["queueWritten"] };

/** How a run's agent ends: the record it files, the outcome it writes, and the state it goes to. */
export type FilesThenEnds = { record: string; outcome: Record<string, unknown>; end: string; heldAt?: Reached };

/** A ticket the board files, by its key and url. */
export type FiledTicket = { key: string; url: string };

/** Files a ticket through the tracker, and gives the ticket it made. */
export type CreateFiling = () => Promise<FiledTicket>;

/** A plan the tracker attached: the ticket it is attached to, its files, and the state it was moved to. */
export type AttachedPlan = { key: string; files: string[]; state: string | null };

/** The options of `endWith`: the run's folder, the herdr name of its worker, and the outcome the worker writes. */
export type EndWithGiven = { dir: string; name: string; outcome: Record<string, unknown> };

/** The options of a draft pool: whether its run's transcript is written. */
export type DraftOptions = { transcript?: boolean };
export type StateMove = { from: string; to: string };
