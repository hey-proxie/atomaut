/**
 * The results file of a run, read strictly: a field that is wrong or unknown is refused, never skipped.
 */
import { isAmountOrUnknown, isText, isWholeFromOne, jsonOf, objectOf } from "./fields.ts";
import type { Field } from "./fields.types.ts";
import type { Results, Revision, ScoringTotals, Trial } from "./results.types.ts";

const OUTCOMES = new Set(["passed", "failed", "timeout", "crashed", "missing-revision", "not-started"]);
const AMOUNT: Field = { isValid: isAmountOrUnknown, wants: "a number from 0, or null when unknown" };
const TEXT: Field = { isValid: isText, wants: "a text" };
const TEXT_OR_NULL: Field = { isValid: (value) => value === null || isText(value), wants: "a text or null" };
const LIST: Field = { isValid: Array.isArray, wants: "a list" };
const OBJECT: Field = { isValid: (value) => typeof value === "object" && value !== null && !Array.isArray(value), wants: "an object" };

const RESULTS_FIELDS: Readonly<Record<keyof Results, Field>> = {
  version: { isValid: (value) => value === 1, wants: "1" },
  mode: { isValid: (value) => value === "simulated" || value === "live", wants: "simulated or live" },
  planSha: TEXT,
  baseline: OBJECT,
  candidate: OBJECT,
  model: TEXT,
  effort: TEXT,
  cases: { isValid: (value) => Array.isArray(value) && value.every(isText) && new Set(value).size === value.length, wants: "a list of case names, each once" },
  trials: LIST,
  holdoutUses: { isValid: (value) => value === undefined || (Number.isSafeInteger(value) && (value as number) >= 0), wants: "a whole number from 0" },
  scoring: { isValid: (value) => value === undefined || OBJECT.isValid(value), wants: "an object" },
};

const COUNT: Field = { isValid: (value) => Number.isSafeInteger(value) && (value as number) >= 0, wants: "a whole number from 0" };
const SCORING_FIELDS: Readonly<Record<keyof ScoringTotals, Field>> = { calibrated: COUNT, scorable: COUNT, setAside: COUNT };

const REVISION_FIELDS: Readonly<Record<keyof Revision, Field>> = { ref: TEXT, sha: TEXT_OR_NULL };

const TRIAL_FIELDS: Readonly<Record<keyof Trial, Field>> = {
  case: TEXT,
  arm: { isValid: (value) => value === "baseline" || value === "candidate", wants: "baseline or candidate" },
  trial: { isValid: isWholeFromOne, wants: "a whole number from 1" },
  outcome: { isValid: (value) => OUTCOMES.has(value as string), wants: `one of ${[...OUTCOMES].join(", ")}` },
  reason: TEXT_OR_NULL,
  taskCommit: TEXT_OR_NULL,
  checks: { isValid: (value) => OBJECT.isValid(value) && Object.values(value as object).every((passed) => typeof passed === "boolean"), wants: "an object of true or false" },
  interventions: AMOUNT,
  wallMs: AMOUNT,
  tokens: AMOUNT,
  costUsd: AMOUNT,
};

/**
 * The results a file's text holds. THROWS naming the place that is wrong. PURE.
 * @param text the results file's text
 */
export function parseResults(text: string): Results {
  const results = objectOf(jsonOf(text, "the results"), RESULTS_FIELDS, "the results") as Results;
  objectOf(results.baseline, REVISION_FIELDS, "baseline");
  objectOf(results.candidate, REVISION_FIELDS, "candidate");
  if (results.scoring !== undefined) objectOf(results.scoring, SCORING_FIELDS, "scoring");
  for (const [at, trial] of results.trials.entries()) objectOf(trial, TRIAL_FIELDS, `trial ${at + 1}`);
  return results;
}
