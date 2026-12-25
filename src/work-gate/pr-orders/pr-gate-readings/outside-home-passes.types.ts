import type { GhRun, LineSink } from "../../index.types.ts";
import type { deliberateRefusalVerdict } from "../../../decisions/deliberate-refusal.ts";

export type RefusalsShadow = {
  repo: string; number: number; head: string; at: string;
  /** What the home says, and the reason line it would give (`clear` when it passes). */
  home: "pass" | "refuse"; reason: string;
  /** What the project's job said at this head. */
  job: "pass" | "refuse";
  agreement: "agree" | "disagree";
};

/** The seams of `settleOutsideArm`: the repository, the command and log seams, and the switch. */
export type OutsideArmSeams = { scope: string; run: GhRun; log: LineSink; switchesPath?: string; on?: boolean; };

/** The seams of `settleOutsideRefusals`: the repository, the seams, the state directory, the switch, the clock and the verdict. */
export type OutsideRefusalsSeams = { scope: string; run: GhRun; log: LineSink; stateDir: string; switchesPath?: string; on?: boolean; now?: () => string; verdictOf?: typeof deliberateRefusalVerdict; };

/** The shadow records one pass wrote. */
export type RecordedShadows = { recorded: RefusalsShadow[]; };

/** A pull request the home asks about this tick: its head and author, and the job's verdict at that head. */
export type Asking = { pr: any; head: string; author: string | undefined; job: "pass" | "refuse"; };

/** The steps one shadow record is built from and written with. */
export type ShadowSeams = { scope: string; run: GhRun; log: LineSink; stateDir: string; now: () => string; verdictOf: typeof deliberateRefusalVerdict; };

/** A pull request's head oid and its author's login, each empty or undefined when the pull request does not say them. */
export type HeadAuthor = { head: string; author: string | undefined };

/** The home verdict's words for a shadow record: the home's answer and its reason. */
export type VerdictWords = { home: "pass" | "refuse"; reason: string };

/** An error with a code, as a file system call throws it. */
export type CodedError = { code?: string; };
