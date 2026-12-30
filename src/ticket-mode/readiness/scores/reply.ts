// @ts-check
/** module: the score and reasons the model's reply holds, checked, or why it holds none. PURE */
import type { ExecResult } from "../../../plugins/manifest/dependencies.types.ts";
import { objectIn, replyOf } from "../../retro/retro-prompt.ts";
import type { RawScoreReply, ScoreFailure, ScoreReply, ScoreResult } from "../readiness.types.ts";

/** The highest score: a ticket ready to build. */
export const MAX_SCORE = 100;

/** The most reasons a score keeps, and the longest each is kept. */
export const MAX_REASONS = 3;
export const REASON_CHARS = 200;

/**
 * The first line of what a failed run said, for its kept reason. PURE.
 *
 * @param answer the headless run's result, whose status and output say what failed
 */
const failureOf = (answer: ExecResult): string => `the model's answer could not be read (exit ${String(answer.status)}): ${(answer.stderr || answer.stdout).trim().split("\n", 1)[0] ?? ""}`.slice(0, REASON_CHARS);

/** What a headless run's `answer` comes to: the score and reasons its reply holds, or why it holds none. The board's scorer and the offline check (`scripts/evals/check-readiness.ts`) both read it so. PURE. */
export function answerOf(answer: ExecResult): ScoreResult | ScoreFailure {
  const reply = answer.status === 0 ? replyOf(answer.stdout) : null;
  return (reply === null ? null : scoreOf(reply)) ?? { failed: failureOf(answer) };
}

/** The score and reasons in the model's `reply`, checked: a whole number from 0 to 100, and at most {@link MAX_REASONS} reasons, each on one line. Null when the reply holds no score. PURE. */
export function scoreOf(reply: string): ScoreResult | null {
  const answer = objectIn(reply) as RawScoreReply | null;
  if (!isHoldingScore(answer)) return null;
  const score = Math.min(MAX_SCORE, Math.max(0, Math.round(answer.score)));
  const listed = Array.isArray(answer.reasons) ? answer.reasons : [];
  const reasons = listed.filter((reason): reason is string => typeof reason === "string").map((reason) => reason.replaceAll(/\s+/g, " ").trim().slice(0, REASON_CHARS)).filter(Boolean);
  return { score, reasons: reasons.slice(0, MAX_REASONS) };
}

/**
 * Whether the model's answer is an object with a finite number for its score. PURE.
 *
 * @param answer the model's answer, or null when there is none
 */
function isHoldingScore(answer: RawScoreReply | null): answer is ScoreReply {
  return answer !== null && typeof answer === "object" && typeof answer.score === "number" && Number.isFinite(answer.score);
}
