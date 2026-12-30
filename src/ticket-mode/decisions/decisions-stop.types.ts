import type { PullNow } from "../pull-reading/pull-now-command.types.ts";

/** What the judgment reads: the files of the ticket's folder and the head a pull request has now. */
export type Reads = Readonly<{ exists: (path: string) => boolean; read: (path: string) => string; pull: (url: string) => PullNow | null }>;

/** The judgment: refuse with what to ask and the words the count limit uses, allow with what to say out loud, or null when the stop stands. */
export type DecisionsJudgment = Readonly<{ ask: string; stuck: string } | { say: string }> | null;

/** A round the board recorded: its new lines of the Decisions, and the head each pull request had when it began, or null when it had none. */
export type Round = Readonly<{ added: readonly string[]; heads: Readonly<Record<string, string | null>> }>;

/** Whether the pull requests of a round have moved, or one could not be read. */
export type PushedVerdict = { moved: true } | { unread: string } | { moved: false };

/** The result of comparing one pull request's head with the round's: moved, unread, or null when it has not moved. */
export type HeadVerdict = { moved: true } | { unread: string } | null;
