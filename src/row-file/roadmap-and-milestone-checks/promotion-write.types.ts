import type { fetchLabels as fetchIssueLabels } from "../../row-claim-program.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { fetchIssueBoardStatus } from "../title-kind-and-label-refusals/filing-read-back.ts";
import type { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";
import type { SpecLintAtPromotion } from "./promotion-gate.types.ts";

/** A refused act: its exit code (1 when nothing was changed, 2 when something was written and is unconfirmed), and the message. */
export type ActRefusal = { ok: false; code: number; message: string; };

/** The outcome of an act: done with its message, or refused. */
export type ActOutcome = ActRefusal | { ok: true; message: string; };

/** The reads and writes a promotion makes, each one injectable. */
export type PromotionSeams = {
  run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
  fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
  ensureLabels: typeof ensureLabelsOn;
};

/** The injectable seams of `promoteRow`, and the spec lint's settings at promotion. */
export type PromoteDependencies = Partial<PromotionSeams> & { specLint?: SpecLintAtPromotion; };

/** The seams `promoteAndVerify` is given: all of the promotion's seams, and the spec lint's settings at promotion. */
export type PromoteAndVerifyDependencies = PromotionSeams & { specLint?: SpecLintAtPromotion; };

/** What a fresh read of a row says: its labels, and its Status on the board (`null` when it is not on the board). */
export type PromotedRowFacts = { labels: string[]; boardStatus: string | null; };

/** The labels read again just before the label write: the refusal, or the labels the write is computed from. */
export type FreshLabels = { refusal: string; } | { refusal: null; labels: string[]; };
