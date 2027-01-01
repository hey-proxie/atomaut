/**
 * `atomaut eval`: `compare` judges a stored run by its plan, and `demo` shows the rule on simulated runs. Neither calls a model, the tracker or the code host.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { CommandStopError } from "../lib/processes/command-end.ts";
import type { Command, Destination, EvalOptions, Planned, Writer } from "./command.types.ts";
import { compareResults } from "./compare-results.ts";
import { demoScenarios } from "./demo.ts";
import type { Scenario } from "./demo.types.ts";
import { parsePlan } from "./plan.ts";
import { renderJson, renderMarkdown, renderSummary } from "./report.ts";
import { parseResults } from "./results.ts";
import type { Comparison } from "./verdict.types.ts";

export const USAGE = [
  "usage: atomaut eval compare --results <results.json> --plan <plan.json> [--out <folder>]",
  "       atomaut eval demo [--out <folder>]",
].join("\n");

/** The plan a person copies and edits before a run. */
export const DEFAULT_PLAN_FILE = new URL("default-plan.json", import.meta.url);
/** A command that was refused, and results that are no evidence, exit with this. */
const REFUSED = 2;

/**
 * Runs `atomaut eval` and answers its exit code: 0, or 2 for results that are invalid. Stops with a reason on a command or a file it cannot read.
 * @param argv what follows `atomaut eval`
 * @param write where the report is printed
 */
export function evalCommand(argv: readonly string[], write: Writer): number {
  const [name, ...rest] = argv;
  if (name === "compare") return refusing(() => compare(optionsOf(rest, ["results", "plan", "out"]), write));
  if (name === "demo") return refusing(() => demo(optionsOf(rest, ["out"]), write));
  throw new CommandStopError(USAGE, REFUSED);
}

function refusing(run: Command): number {
  try {
    return run();
  } catch (error) {
    throw new CommandStopError(`REFUSED: ${(error as Error).message}\n${USAGE}`, REFUSED, { cause: error });
  }
}

function optionsOf(argv: readonly string[], names: readonly (keyof EvalOptions)[]): EvalOptions {
  const options = Object.fromEntries(names.map((name) => [name, { type: "string" as const }]));
  return parseArgs({ args: [...argv], options, allowPositionals: false }).values as EvalOptions;
}

function compare({ results, plan, out }: EvalOptions, write: Writer): number {
  if (results === undefined || plan === undefined) throw new Error("compare needs --results and --plan");
  const comparison = compareResults(parseResults(readFileSync(results, "utf8")), parsePlan(readFileSync(plan, "utf8")));
  if (out !== undefined) writeReports(out, comparison);
  write(renderMarkdown(comparison));
  return comparison.verdict === "invalid" ? REFUSED : 0;
}

function writeReports(folder: string, comparison: Comparison): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "report.md"), renderMarkdown(comparison));
  writeFileSync(join(folder, "report.json"), renderJson(comparison));
}

/**
 * Prints each scenario's verdict, every line marked as simulated. With `--out`, keeps each one's plan, results and reports, which `compare` reads again.
 * @param options the command's options
 * @param options.out the folder each scenario is kept in, when one is given
 * @param write where the report is printed
 */
function demo({ out }: EvalOptions, write: Writer): number {
  const planText = readFileSync(DEFAULT_PLAN_FILE, "utf8");
  const plan = parsePlan(planText);
  for (const scenario of demoScenarios(plan)) showScenario(scenario, { plan, planText }, { out, write });
  return 0;
}

/**
 * Prints one scenario, and keeps its files when a folder is given.
 * @param scenario the made-up run
 * @param planned the plan, and its file's text, as it is kept beside the results
 * @param to where the scenario goes: printed by `write`, and kept under `out`
 */
function showScenario(scenario: Scenario, planned: Planned, to: Destination): void {
  const { plan, planText } = planned;
  const comparison = compareResults(scenario.results, plan);
  to.write(simulatedText(scenario, comparison));
  if (to.out !== undefined) keep(join(to.out, scenario.name), { "plan.json": planText, "results.json": `${JSON.stringify(scenario.results, null, 2)}\n` }, comparison);
}

/** A scenario's heading, from its `name` and what it `shows`, and the summary of its `comparison`, every line marked as simulated. */
function simulatedText({ name, shows }: Scenario, comparison: Comparison): string {
  const lines = [`=== ${name}: ${shows} ===`, ...renderSummary(comparison).split("\n").filter((line) => line !== "")];
  return lines.map((line) => `[simulated] ${line}\n`).join("");
}

function keep(folder: string, files: Readonly<Record<string, string>>, comparison: Comparison): void {
  writeReports(folder, comparison);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
}
