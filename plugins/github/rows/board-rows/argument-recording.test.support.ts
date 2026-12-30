/** A `run` that keeps the argument lists, and how the tests read them back. */

import type { RowsHelpers, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rowsReadHelpers } from "../../../../src/plugins/handed-to-plugins/rows-light-helpers.ts";
import type { ArgumentsAnswer } from "../board-rows.types.ts";
import { createRows } from "../index.ts";

export const rows = () => createRows(() => rowsReadHelpers() as unknown as RowsHelpers);
export const REPO = "a11ign/a11ign";

/**
 * A `run` that keeps every argument list it was handed and answers `answer` (text, or a function of the arguments); a function that throws is a refused call.
 * The tests check what the argument lists, the `--jq` filters and the GraphQL documents say, because the board's own tests run on the fake code host.
 * @param answer the text the run answers, or a function of the argument list that answers it
 */
export function recording(answer: string | ArgumentsAnswer = "") {
  const calls: string[][] = [];
  const run: RowsRun = (arguments_) => { calls.push([...arguments_]); return typeof answer === "function" ? answer(arguments_) : answer; };
  return { run, calls };
}
/**
 * The value after `flag` in an argument list.
 * @param arguments_ the argument list of a call
 * @param flag the flag whose value is wanted
 */
export const after = (arguments_: string[], flag: string) => arguments_[arguments_.indexOf(flag) + 1];
/**
 * The `-f key=value` and `-F key=value` variables of a `gh api graphql` call, without the query.
 * @param arguments_ the argument list of a `gh api graphql` call
 */
export function variables(arguments_: string[]): Record<string, string> {
  return Object.fromEntries(arguments_.filter((a, i) => ["-f", "-F"].includes(arguments_[i - 1]) && !a.startsWith("query=")).map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]));
}
export const queryOf = (arguments_: string[]) => String(arguments_.find((a) => a.startsWith("query=")) ?? "").slice("query=".length);
export const refusal = (stderr: string) => Object.assign(new Error("Command failed: gh"), { status: 1, stderr });
export const refused: RowsRun = () => { throw refusal("gh: GraphQL: Could not resolve to a Repository"); };
