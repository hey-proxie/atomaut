/**
 * The plan of an evaluation: read strictly, and named by a hash that the results carry, so no result is judged by a rule written after it.
 */
import { createHash } from "node:crypto";

import { isAmountOrUnknown, isWholeFromOne, jsonOf, objectOf } from "./fields.ts";
import type { Field } from "./fields.types.ts";
import type { RunPlan } from "./plan.types.ts";

const FIELDS: Readonly<Record<keyof RunPlan, Field>> = {
  version: { isValid: (value) => value === 1, wants: "1" },
  primaryMetric: { isValid: (value) => value === "held-out-pass-rate", wants: "held-out-pass-rate" },
  minimumImprovement: { isValid: (value) => typeof value === "number" && value > 0 && value <= 1, wants: "a share above 0 and at most 1" },
  minimumCases: { isValid: isWholeFromOne, wants: "a whole number from 1" },
  trialsPerCase: { isValid: isWholeFromOne, wants: "a whole number from 1" },
  maxMedianCostRise: { isValid: (value) => value !== null && isAmountOrUnknown(value), wants: "a share from 0" },
};

/**
 * The plan a file's text states. THROWS naming the field that is wrong, missing or unknown. PURE.
 * @param text the plan file's text
 */
export function parsePlan(text: string): RunPlan {
  return objectOf(jsonOf(text, "the plan"), FIELDS, "the plan") as RunPlan;
}

/**
 * The hash a run stores beside its results. It reads the fields of `plan` in one order, so the layout of the file changes nothing. PURE.
 */
export function planHash(plan: RunPlan): string {
  const fields = Object.keys(FIELDS) as (keyof RunPlan)[];
  return createHash("sha256").update(JSON.stringify(fields.map((name) => [name, plan[name]]))).digest("hex");
}
