import type { answerQueue } from "../pool-merge-queue/pool-merge-queue.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** A pull request to ask about, and the ticket it is for. */
export type Watched = Readonly<{ url: string; key: string }>;

/** A watched pull request, and when it was read. */
export type Seen = Watched & Readonly<{ now: number }>;

/** Whether a pull request, by its address, is one the watch is to ask about. */
export type PullAsked = (url: string) => boolean;

/** What a test's finished run says: its outcome kind, and the entry's fields that replace the defaults. */
export type FinishedOptions = Readonly<{ kind?: string } & Partial<Entry>>;

/** The pull requests a queue answer is asked about, as the queue's answer takes them. */
export type Pulls = Parameters<typeof answerQueue>[2];
