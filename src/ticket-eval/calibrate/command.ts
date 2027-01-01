/**
 * The words of `atomaut eval calibrate`.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import type { LazyRunHost, Writer } from "../command.types.ts";
import { jobsOf, untilCancelled } from "../run/command.ts";
import { calibrate } from "./calibrate.ts";
import type { CalibrateOptions } from "./calibrate.types.ts";

export const CALIBRATE_USAGE = "       atomaut eval calibrate [--case <KEY>]... [--jobs <n>] [--again] [--out <folder>]";

/**
 * Calibrates what `argv` asks.
 * @param argv what follows `eval calibrate`
 * @param hostOf builds what is read and run with, once the words are read
 * @param write where the table is printed
 */
export async function calibrateCommand(argv: readonly string[], hostOf: LazyRunHost, write: Writer): Promise<number> {
  const options = calibrateOptions(argv, process.env);
  const host = await hostOf();
  return untilCancelled((cancelled) => calibrate(options, host, { write, cancelled }));
}

/**
 * The calibration `argv` asks for. `--jobs` follows the rule of `eval run`. THROWS on words it does not know, `--live` among them: a calibration has no builder.
 * @param argv what follows `eval calibrate`
 * @param environment the command's environment
 */
export function calibrateOptions(argv: readonly string[], environment: Readonly<Record<string, string | undefined>>): CalibrateOptions {
  const { values } = parseArgs({
    args: [...argv], allowPositionals: false,
    options: { case: { type: "string", multiple: true }, jobs: { type: "string" }, again: { type: "boolean" }, out: { type: "string" } },
  });
  return { cases: values.case ?? [], jobs: jobsOf(values.jobs, environment.ATOMAUT_BUDGET_JOBS), isAgain: values.again === true, out: values.out === undefined ? null : resolve(values.out) };
}
