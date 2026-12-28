import type { BlockedRead, RetireHow, ReviewBrief, Reviewer, ReviewerDialog, ReviewerProgress, ReviewerRef, ReviewerSettled, StartHow } from "../contracts/reviewer.types.ts";

/** The fake as a reviewer: it has every optional operation but `seatLabelOf`. */
export type FakeReviewerPort = Required<Omit<Reviewer, "seatLabelOf">> & Pick<Reviewer, "seatLabelOf">;

/** Whether a reviewer, by its ref, is live. */
export type RefPredicate = (ref: ReviewerRef) => boolean;

/** One live fake reviewer: its label and how its turn stands. */
export type FakeLiveEntry = { label: string; turn: ReviewerSettled };

/** How the fake's starts and retires were asked, and the continues it sent. */
export type FakeStallCalls = Readonly<{ nudged: ReviewerRef[]; startedHow: (StartHow | undefined)[]; retiredHow: (RetireHow | undefined)[] }>;

/** The fake's progress methods, over what each reviewer shows. */
export type FakeProgressSeams = {
  progressing: (ref: ReviewerRef, progress: ReviewerProgress | null) => void;
  progress: (ref: ReviewerRef) => Promise<ReviewerProgress | null>;
  nudge: (ref: ReviewerRef) => Promise<{ prompted: true } | { refusal: string }>;
};

/** The fake's stall record and progress methods together. */
export type FakeStalls = FakeStallCalls & FakeProgressSeams;

/** The fake's pane: what `unblock` answers, every ref it was asked about, and what a test shows in each. */
export type FakePanes = {
  unblocked: ReviewerRef[];
  unblock: (ref: ReviewerRef) => Promise<ReviewerDialog | null>;
  showing: (ref: ReviewerRef, dialog: ReviewerDialog | null) => void;
};

/** The fake's checkout: the verdict file and the blocked read each head's reviewer left, by `url@head`. */
export type FakeCheckout = {
  keepBlock: (ref: ReviewerRef, read: BlockedRead) => void;
  blockOf: (ref: ReviewerRef) => BlockedRead | null;
  keep: (ref: ReviewerRef, file: string | null) => void;
  fileOf: (ref: ReviewerRef) => string | null;
  forget: (pr: string, live: Map<string, unknown>) => void;
};

/** The fake reviewer's whole state: its refusal, what is live and what it recorded. */
export type FakeReviewer = {
  refusal: string | null;
  loaded: boolean;
  live: Map<string, FakeLiveEntry>;
  checkout: FakeCheckout;
  started: ReviewerRef[];
  briefs: (ReviewBrief | undefined)[];
  closed: ReviewerRef[];
  retired: string[];
  reposted: { ref: ReviewerRef; file: string }[];
  reprompted: ReviewerRef[];
  stalls: FakeStalls;
  panes: FakePanes;
  markLoaded: () => void;
  setRefusal: (reason: string | null) => void;
};

/** A start of a reviewer: the fake, the head it starts on, its brief and how it was asked to start. */
export type StartRequest = { fake: FakeReviewer; ref: ReviewerRef; brief: ReviewBrief | undefined; how: StartHow | undefined };
