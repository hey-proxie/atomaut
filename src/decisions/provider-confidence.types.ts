/** One row of the reading: a question a use put to the provider, and how the provider answered it. */
export type ConfidenceRow = {
  use: string;
  question: string;
  /** Decisions in the window that put this question to the provider. */
  asked: number;
  /** Of those, answers the provider gave and the floor held back. A fall-back for any other reason is `otherFallback`. */
  underFloor: number;
  /** Answers replaced for a reason that is not the floor: a refusal, a 422, a timeout, an unreadable answer. */
  otherFallback: number;
  /** Answers that carried a confidence, which is what `meanConfidence` and `medianConfidence` are over (an answer held back by the floor included: it is what the provider said). */
  answered: number;
  underFloorShare: number;
  meanConfidence: number | undefined;
  medianConfidence: number | undefined;
  /** `lines`: the floor an under-floor answer in the window named. `declared`: the host's own, shown because no answer fell under it. Absent: neither is known. */
  floor: { value: number; from: "lines" | "declared" } | undefined;
};

/** The reading of the decision log over a window: its decisions, one row per question, and the lines that could not be read. */
export type ConfidenceReading = {
  since: number;
  until: number;
  /** Decision lines in the window, one per time the provider was asked. */
  decisions: number;
  rows: ConfidenceRow[];
  /** Lines that were not JSON, or were JSON this module could not read as a decision or an outcome. `lines` are 1-based positions in the input, whatever the window. */
  unreadable: { count: number; lines: number[] };
};

/** The clock, the window and the host's declared floor a reading is taken with. */
export type ReadingOptions = {
  now: number;
  windowMs: number;
  /** The host's declared floor, for a row where no answer fell under it and so no line named one. */
  declaredFloor?: number;
};

/** One answer of a decision line, as the reading uses it. */
export type AnswerReading = { fellBack: boolean; confidence: number | undefined; underFloor: boolean; floor: number | undefined };

/** One decision line of the log: its use, when it was made, and its answers by question. */
export type DecisionLine = { use: string; at: number; answers: Array<[string, AnswerReading]> };

/** One log line, read as a decision, an outcome, a blank line, or a line that cannot be read. */
export type Parsed = { kind: "decision"; decision: DecisionLine } | { kind: "outcome" } | { kind: "blank" } | { kind: "unreadable" };

/** A line read as a decision. */
export type DecisionParsed = Extract<Parsed, { kind: "decision" }>;

/** The counts of one question across the window, with its latest floor. */
export type Tally = { use: string; question: string; asked: number; underFloor: number; otherFallback: number; confidences: number[]; floor: { value: number; at: number } | undefined };

/** The window's scan: its bounds, its decisions, the tallies by question, and the lines that could not be read. */
export type Scan = { since: number; until: number; decisions: number; tallies: Map<string, Tally>; unreadable: number[] };

/** An error that may carry a `code`, such as a file system error. */
export type ErrorWithCode = { code?: string };

/** One answer a test writes into a decision line: the answer's fields, as the log holds them. */
export type AnswerLine = Record<string, unknown>;

/** The window a test reads the log over: its length and the host's declared floor, when it declares one. */
export type ReadingWindow = { windowMs?: number; declaredFloor?: number };
