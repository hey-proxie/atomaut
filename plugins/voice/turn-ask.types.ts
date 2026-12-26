import type { Segment } from "./utterance.types.ts";

/** The model's answer for `samples`: true for a finished turn, false for an unfinished one, null for none. */
export type FinishedTurn = (samples: Int16Array) => Promise<boolean | null>;

/** What the listener is hearing: its segment so far, the pause at its end, and the mark of this reading. */
export type Sofar = Readonly<{ segment: Segment; silentMs: number; mark: object }>;

/** The fields of a reading's mark that tell one reading from another: what was heard, and how long it was voiced. */
export type ReadingMark = Readonly<{ heard?: unknown; voicedMs?: number }>;

/** The model's verdict on a reading: finished or not, "pending" while it is asked, or "failed" when it gives no answer. */
export type Verdict = boolean | "pending" | "failed";

/** What `#answered` is told: the model's verdict, and what to call when it says the turn is finished. */
export type Answer = Readonly<{ verdict: Verdict; onFinished: OnFinished }>;

/** What is called with the mark of a reading the model says is finished. */
export type OnFinished = (mark: object) => void;
