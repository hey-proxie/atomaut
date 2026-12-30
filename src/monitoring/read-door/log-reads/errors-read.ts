/** `GET /read/v1/errors`: the failed units and repeated errors of the window, asked by `readErrors` itself, as `atomaut errors` asks them. */
import { readErrors } from "../../../ticket-mode/failure-alerts/errors.ts";
import type { ErrorsRead } from "../../../ticket-mode/failure-alerts/errors.types.ts";
import { answered, refusal, storeFailure } from "../answers.ts";
import { namesOf } from "../asked.ts";
import type { CutWindow, ErrorRows, Names, ReadAnswer, ReadInput, Row } from "../door.types.ts";
import { fitted } from "../fitted.ts";
import { judged, shortenedCut } from "../hidden.ts";
import { flooredWindow } from "./floored-window.ts";
import { wholeRows } from "./whole-rows.ts";

export async function errorsRead(input: ReadInput): Promise<ReadAnswer> {
  const names = namesOf(input.parameters);
  if ("error" in names) return refusal(400, names.error);
  const floored = flooredWindow(input);
  if ("status" in floored) return floored;
  return storedErrors(input, names, floored);
}

async function storedErrors(input: ReadInput, names: Names, floored: CutWindow): Promise<ReadAnswer> {
  try {
    return await errorsAnswer(input, names, floored);
  } catch (error) {
    return storeFailure("log", error);
  }
}

/** The answer for `names` from the `stores`, within `limits`, over the `window`, whose shortening is `cut`. A window the floor left empty asks no store. */
async function errorsAnswer({ stores, limits }: ReadInput, names: Names, { window, cut }: CutWindow): Promise<ReadAnswer> {
  const store = wholeRows(limits);
  const isEmpty = window.untilMs <= window.sinceMs;
  const read = isEmpty ? { failedUnits: [], errors: [] } : await readErrors(stores.logs, { ...names, ...window }, { readMs: limits.readMs, post: store.post });
  const { failedUnits, errors, hidden, cut: left } = await errorRows(read);
  return answered({ failedUnits, errors, hidden }, { ...window, rows: failedUnits.length + errors.length, cut: [...cut, ...store.cut(), ...left], hidden });
}

/** The rows of `failedUnits` and `errors` that hold no secret and fit in one answer. */
async function errorRows({ failedUnits, errors }: Pick<ErrorsRead, "failedUnits" | "errors">): Promise<ErrorRows> {
  const failed = await judged<Row>(failedUnits);
  const repeated = await judged<Row>(errors);
  const failedFit = fitted(failed.rows);
  const bothFit = fitted([...failedFit.rows, ...repeated.rows]);
  const cut = [...shortenedCut(failed.shortened + repeated.shortened), ...failedFit.cut, ...bothFit.cut];
  return { failedUnits: failedFit.rows, errors: bothFit.rows.slice(failedFit.rows.length), hidden: failed.hidden + repeated.hidden, cut };
}
