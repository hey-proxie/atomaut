// @ts-check
/** The records a head keeps of its red checks: how they are worded, and how many reruns the head has had. */
import type { FlakeCandidate } from "../../board-view/check-rerun-record.types.ts";
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import { failedTestOf } from "../failure-words.ts";
import type { CheckStep, NotedHead, ReadCheck, RerunningHead,RerunReason, RerunRecordOptions } from "../red-check-transitions.types.ts";

/** The reasons a red check is rerun for at one head: the code failed it, the worker's reply says it is not the change's, or the infrastructure failed it. */
export const RERUN_REASONS = ["code", "reply", "infrastructure"] as const satisfies readonly RerunReason[];

/**
 * The most reruns of one red check at one head, as many as there are reasons: the property tests of `pr-state-machine.test.ts` hold every random sequence to it. A head's record keeps only its last answer, so it counts the reruns made at the head (`CheckHead.reruns`): a failure newer than the one a round answered is rerun again only under this.
 */
export const RED_RERUNS_PER_HEAD = RERUN_REASONS.length;

/** The characters of a head the card names, as GitHub's own short form does. */
const HEAD_CHARS = 8;

/**
 * A head as the card names it. PURE.
 * @param head the head's full commit id
 */
export const shortHead = (head: string): string => head.slice(0, HEAD_CHARS);

/**
 * The names of checks, as a note lists them. PURE.
 * @param checks the checks whose names are listed
 */
export const checkNames = (checks: readonly Pick<ReadCheck, "name">[]): string => checks.map((check) => check.name).join(", ");

export const reasons = (checks: readonly ReadCheck[]): string => [...new Set(checks.map((check) => check.infrastructure))].join(" and ");

export const NOTHING: CheckStep = { do: "nothing" };

/** The reruns the board has made at `head`, by the record `known` it holds. PURE. */
export const rerunsAt = (known: CheckHead | undefined, head: string): number => (known?.head === head ? known.reruns ?? 0 : 0);

export const isAtRerunBound = (known: CheckHead | undefined, head: string): boolean => rerunsAt(known, head) >= RED_RERUNS_PER_HEAD;

/** The rerun count of `head` by its record `known`, as a part of a later record of the head. PURE. */
export const carriedReruns = (known: CheckHead | undefined, head: string): Pick<CheckHead, "reruns"> => (rerunsAt(known, head) === 0 ? {} : { reruns: rerunsAt(known, head) });

/**
 * A round's record, which says which failure it answers: a later one at the head is new (HEY-583). PURE.
 * @param known the record the board holds for the pull request
 * @param head the head the round is for
 * @param answeredTo when the newest failure the round answers finished, or when the round was decided
 */
export const roundRecord = (known: CheckHead | undefined, head: string, answeredTo: number): CheckHead => ({ head, step: "round", answeredTo, ...carriedReruns(known, head) });

/**
 * Whether a record is the rerun of the code's own checks at `head`, which has not yet come out green and been recorded. PURE.
 * @param known the record the board holds for the pull request
 * @param head the head the watch read, or null
 */
export const isUnsettledRerun = (known: CheckHead | undefined, head: string | null): known is RerunningHead =>
  known?.step === "rerun" && known.head === head && known.rerun !== undefined && known.rerun.passed !== true && known.rerun.candidates.length > 0;

/**
 * The flake candidates of the checks a rerun is for: the test or step that failed in each, and the run it failed in. PURE.
 * @param checks the red checks the rerun is for
 */
const candidatesOf = (checks: readonly ReadCheck[]): FlakeCandidate[] =>
  checks.flatMap((check) => (check.detailsUrl === null ? [] : { test: failedTestOf(check), check: check.name, run: check.detailsUrl }));

/**
 * The record of a rerun of the code's own red checks (A11-300), with what failed kept for the flake log. PURE.
 * @param options the rerun's parts
 * @param options.head the head the rerun is at
 * @param options.note the card's line for the rerun
 * @param options.kind why the checks are rerun: the code's own failure, or a reply's
 * @param options.at when the rerun was decided
 * @param options.checks the red checks rerun, with what failed in each
 */
export const rerunRecord = (options: RerunRecordOptions): NotedHead => {
  const { head, note, kind, at, checks } = options;
  return { head, step: "rerun", note, rerun: { for: kind, at, candidates: candidatesOf(checks) } };
};

/**
 * A step that names a person, with the record that says why. PURE.
 * @param head the head the step is at
 * @param note the card's line for the head
 * @param extra the record's fields beyond the head and the note
 */
export const named = (head: string, note: string, extra: Partial<CheckHead>): CheckStep => ({ do: "name", record: { head, step: "named", note, ...extra } });
