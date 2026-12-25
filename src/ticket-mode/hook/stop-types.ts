/**
 * The shapes a stop's judgment passes between its checks: the outcome file as it was read, the filesystem a stop uses, the judgment a check returns, and the options `stopVerdict` takes.
 */
import type { PaperworkAnswer } from "../paperwork/command-read.ts";
import type { PullNow } from "../pull-now-command.types.ts";
import type { WriterMode } from "../queue/queue-entries-and-outcomes.ts";
import type { HookResult } from "./refusal.ts";

export const MAX_STOP_REFUSALS = 2;

/** An outcome file as a stop read it: its text and its time in ms, from the one read. */
export type OutcomeRead = Readonly<{ text: string; mtime: number }>;

/** The filesystem a stop reads and writes, passed as one value so the helpers below take at most two arguments. */
export type StopIo = Readonly<{
  exists: (path: string) => boolean; read: (path: string) => string; write: (path: string, text: string) => void;
  /** The names of the plan files in a plan folder, as the board takes them. */
  planNames: (planDir: string) => string[];
  /** The head and the description a pull request has now, or null when they could not be read (A11-290). */
  pull: (url: string) => PullNow | null;
  /** What a pull request's paperwork is missing (HEY-375), or why it could not be read; absent, a stop asks nothing of it. */
  paperwork?: (url: string, withinMs: number) => PaperworkAnswer;
}>;

/** The outcome file a stop is judged on, the stamp a `working` one leaves beside it, the transcript that may wake it, and the mode of the new-ticket run it is, whose outcomes are the writer's (A11-267), or null for a ticket run. */
export type StopSubject = Readonly<{ outcome: string; stamp: string; transcriptPath: string | undefined; writer: WriterMode | null }>;

/** A stop's judgment: allowed (`verdict`), or refused with what to ask (`ask`) and the words the count limit uses for it (`stuck`). */
export type Judgment = Readonly<{ verdict: HookResult } | { ask: string; stuck: string }>;

/** What a stop's judgment is asked for: the ticket's directory and the outcome file's path, the outcome the stop found, the io the stop reads and writes with, and the message and transcript path the payload carries. */
export type StopAsk = Readonly<{ ticketDir: string; outcome: string; found: OutcomeRead | null; io: StopIo; lastMessage: string | undefined; transcriptPath: string | undefined; read: (path: string) => string }>;

/** The `QUESTION.md` files that name no item of the list, as the ticket's key and the file's path; or `unread`, why the run's list of plan folders could not be read, which is not "no question". */
export type OffListQuestions = Readonly<{ found: readonly { key: string; path: string }[] } | { unread: string }>;

/** What one stop run is given: the ticket folder, the outcome and count files, the io, and the outcome reader and payload the stop was called with. */
export type StopRun = Readonly<{ ticketDir: string; outcome: string; counter: string; io: StopIo; readOutcome: (path: string) => OutcomeRead | null; lastMessage: string | undefined; transcriptPath: string | undefined }>;

/** The options `stopVerdict` takes: what the stop reads and writes, and what its payload carries. Every field is optional. */
export type StopOptions = {
  exists?: (path: string) => boolean; read?: (path: string) => string; write?: (path: string, text: string) => void;
  readOutcome?: (path: string) => OutcomeRead | null;
  planNames?: (planDir: string) => string[];
  pull?: (url: string) => PullNow | null;
  paperwork?: (url: string, withinMs: number) => PaperworkAnswer;
  transcriptPath?: string;
  lastMessage?: string;
};
