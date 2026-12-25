import type { OutsideArmPr, OutsideArmVerdict } from "../auto-arm/outside-arm-verdict.types.ts";
import type { LineSink } from "./arm-pr.types.ts";

/** What one pass did, by pull request number. `failed` is a pull request the home tried to arm and could not: it is named, never counted. `cannotAsk` is a list that could not be read, which is INCONCLUSIVE and never "nothing to do". */
export type OutsideArmResult = { armed: number[]; readied: number[]; left: Array<{ number: number; why: string; }>; failed: number[]; cannotAsk: boolean; };

/** The two reads a pass decides on: the open pull requests with their policy fields, and whether each is armed. */
export type OutsideArmLists = { listed: OutsideArmPr[]; armedBy: Map<number, boolean>; };

/** The inputs of one outside-home pass over a repository. */
export type OutsidePassInput = {
  repo: string; switchesPath: string; on?: boolean; prs?: OutsideArmPr[]; run?: (ghArguments: string[]) => string; log?: LineSink;
  lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null;
  arm?: (number: number, say: LineSink) => number;
};

/** One pull request an outside pass arms, with its verdict and what the pass has done so far. */
export type ArmOneBound = Readonly<{ repo: string; run: ((ghArguments: string[]) => string) | undefined; log: LineSink; arm: (number: number, say: LineSink) => number; result: OutsideArmResult; pr: OutsideArmPr; verdict: OutsideArmVerdict; }>;

/** The part of an arm's inputs that a whole pass shares. */
export type ArmPassBound = Omit<ArmOneBound, "pr" | "verdict">;

/** The inputs that read the outside lists, with the line a failed read is said through. */
export type ReadOutsideArmListsInput = { repo: string; prs: OutsideArmPr[] | undefined; run?: (ghArguments: string[]) => string; log: LineSink; };

/** The inputs that read the outside lists, where a failed read throws. */
export type OutsideArmListsOrThrowInput = { repo: string; prs: OutsideArmPr[] | undefined; run?: (ghArguments: string[]) => string; };

/** A pull request as a read gives it, with its number. */
export type PullNumber = { number: number | string; };

/** The inputs of the sweep over one repository's unarmed candidates: whether the outside home is in charge. */
export type SweepCandidatesInput = { repo: string; outside: boolean; candidates: string[]; };

/** The inputs of one candidate: whether the outside home is in charge, and the numbers that failed so far. */
export type SweepCandidateInput = { repo: string; outside: boolean; failed: string[]; };

/** A refusal that clears: nothing holds the pull request back. */
export type ClearRefusal = { kind: "clear" };

/** The inputs that read one candidate's facts, with the numbers that failed so far. */
export type ReadFactsInput = { number: string; repo: string; failed: string[]; };

/** The inputs that ask whether a candidate's head is in a fork. */
export type SkipForkHeadInput = { number: string; repo: string; outside: boolean; };

/** The inputs that arm one candidate and read the arm back. */
export type ArmAndReportInput = { number: string; repo: string; reason: string; failed: string[]; };

/** The inputs that report an arm the API confirmed, or did not. */
export type ReportConfirmationInput = { number: string; reason: string; confirmed: boolean; failed: string[]; };

/** The inputs that report an arm call that threw. */
export type ReportArmFailureInput = { number: string; repo: string; cause: unknown; failed: string[]; };

/** The reads and waits that a confirmation or a merged check makes, which a test replaces. */
export type SweepReadDependencies = { read?: (number: string, repository: string) => boolean; sleep?: (ms: number) => void; log?: (line: string) => void; };

/** The arm call's failure: the pull request, its repository, and what the call threw. */
export type ArmFailureInput = { number: string; repo: string; cause: unknown; };

/** The reads that decide what happened after a failed arm call, which a test replaces. */
export type ArmFailureDependencies = { merged?: (number: string, repository: string) => boolean; armed?: (number: string, repository: string) => boolean; };

/** What a failed arm came to: whether it failed, and the line to print. */
export type ArmFailureVerdict = { failed: boolean; line: string; };

/** A pull request as the open list reads it: its number, and whether it is a draft. */
export type CandidateNode = { number: number | string; isDraft?: boolean; };
