import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";

/** A reviewer's `needs a decision`: its whole text, and when it was asked (epoch ms). */
export type Question = Readonly<{ text: string; at: number }>;

/** Why no re-review is to be waited for any longer: none started, or the one the answer started ended with no verdict. */
export type Late = "unstarted" | "ended";

/**
 * Where a question stands: a person's to answer (`owed`), answered and waiting for its re-review (`awaiting`), answered with no re-review in time (`late`), or unanswered with a re-review under way for something else (`reviewing`).
 */
export type QuestionStanding =
  | Readonly<{ state: "owed" | "reviewing" }>
  | Readonly<{ state: "awaiting"; answeredAt: number }>
  | Readonly<{ state: "late"; answeredAt: number; late: Late }>;

/** What a question is judged from. */
export type QuestionFacts = Readonly<{
  question: Question;
  /** The head's look, when it has one. */
  look: Look | undefined;
  /** Whether a person has answered since the look, by a change to the ticket's Decisions or an answer of their session. */
  isAnswerNew: boolean;
  /** Whether a re-review of the head is live. */
  isLive: boolean;
  /** Whether the re-review asked the same again, which the door dropped, or had its verdict refused. */
  isDropped: boolean;
  /** When the run's last round ended. */
  finishedAt: number | undefined;
  now: number;
}>;
