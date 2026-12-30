/**
 * The secret check a board passes every answer through once more (HEY-592), with the door's own functions over the one list of patterns, so that a store host's own answers are covered too. PURE.
 * @module
 */
import { isSecretSeries } from "../../monitoring/read-door/figures/secret-series.ts";
import { hasSecretIn, judged, shortenedCut } from "../../monitoring/read-door/hidden.ts";
import type { ErrorsRead } from "../failure-alerts/errors.types.ts";
import type { ReadBody } from "./scrub.types.ts";

/**
 * An errors answer (`since`, `failedUnits`, `errors`) without the rows that hold a secret, each long field cut. `hidden` and `cut` are there only when there is something to say, and add to what the answer already says. A door's
 * cut field is one character over the limit for its `…`, so it is cut again here to the same text and said in the same words: each cut is said once.
 */
export async function scrubbedErrors({ since, failedUnits, errors, hidden = 0, cut = [] }: ErrorsRead): Promise<ErrorsRead> {
  const failed = await judged(failedUnits);
  const repeated = await judged(errors);
  const left = hidden + failed.hidden + repeated.hidden;
  const cuts = [...new Set([...cut, ...shortenedCut(failed.shortened + repeated.shortened)])];
  return { since, failedUnits: failed.rows, errors: repeated.rows, ...(left > 0 && { hidden: left }), ...(cuts.length > 0 && { cut: cuts }) };
}

/**
 * The lines or figures answer `body` without what holds a secret. A lines answer that says how many it hid counts these too; one that says none, a search by text, keeps saying none.
 */
export async function scrubbed(body: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, unknown>>> {
  const { lines = [], series, hidden } = body as ReadBody;
  if (series !== undefined) return { ...body, series: series.filter(({ labels }) => !isSecretSeries({ metric: labels, values: [] })) };
  const clean = await judged(lines);
  return { ...body, lines: clean.rows, ...(hidden !== undefined && { hidden: hidden + clean.hidden }) };
}

/** The words `error` of a refusal, unless they hold a secret. */
export const safeWords = (error: unknown): string => (typeof error === "string" && !hasSecretIn([error]) ? error : "it gave no reason that can be shown");
