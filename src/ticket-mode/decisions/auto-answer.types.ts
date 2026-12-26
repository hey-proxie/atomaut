import type { AnswerSource, AutoAnswer } from "../queue/auto-answer-record.types.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";

/** One source the model reads: what it is cited by, where it is when it has an address, and its text. */
export type Source = AnswerSource & Readonly<{ text: string }>;

/** What the model is asked with, and answers in its own words: the prompt, and the model's name. Throws when it cannot be asked. */
export type Answerer = (prompt: string, model: string) => Promise<string>;

/** What the model answered, read: the answer, how sure it is, and the labels of the sources it cites. */
export type Reply = Readonly<{ answer: string; confidence: number; sources: readonly string[] }>;

/** What came of asking: an answer the run is sent, or why the question is parked for a person. */
export type Decided = Readonly<{ answered: Omit<AutoAnswer, "question" | "at"> }> | Readonly<{ parked: string }>;

/** The outcome a run stops with when it asks a person: the one the answerer may answer in its place. */
export type NeedsHuman = Extract<Outcome, { kind: "needs-human" }>;

/** What {@link sourcesFor} reads from: the run, its parent ticket when it has one, the ticket's directory (its attachments, and the parent's under `parent/`), the run's folder (its worktrees, by the names in `entry.repos`), and the other runs on the board. */
export type SourceReads = Readonly<{ entry: Entry; parent: Readonly<{ key: string; description: string; url: string }> | null; ticketDir: string; folder: string; others: readonly Entry[] }>;

/** A reply's fields as they are read, before they are checked: any may be missing or of another type. */
export type ReplyFields = { answer?: unknown; confidence?: unknown; sources?: unknown };

/** The `result` field of a `claude -p` output as it is read, before it is checked. */
export type ResultFields = { result?: unknown };
