/**
 * `atomaut eval`: `capture` writes a past ticket as a case, `calibrate` measures how each case is scored, `run` runs two versions of atomaut on the cases, `compare` judges a stored run by its plan, and `demo` shows the rule on simulated runs.
 * Only `run --live` calls a model. `capture` only reads the tracker and the code host; `compare` and `demo` reach neither.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { CommandStopError } from "../lib/processes/command-end.ts";
import { CALIBRATE_USAGE, calibrateCommand } from "./calibrate/command.ts";
import { captureCase, casesDirectory } from "./capture/capture.ts";
import type { CaptureDependencies } from "./capture/case.types.ts";
import { checkCase } from "./capture/check.ts";
import type { CaptureHost, Command, Destination, EvalOptions, Hosts, LaterCommand, LazyRunHost, Planned, Writer } from "./command.types.ts";
import { compareResults } from "./compare-results.ts";
import { demoScenarios } from "./demo.ts";
import type { Scenario } from "./demo.types.ts";
import { parsePlan } from "./plan.ts";
import { renderJson, renderMarkdown, renderSummary } from "./report.ts";
import { parseResults } from "./results.ts";
import { RUN_USAGE, runCommand } from "./run/command.ts";
import type { Comparison } from "./verdict.types.ts";

export const USAGE = [
  "usage: atomaut eval compare --results <results.json> --plan <plan.json> [--out <folder>]",
  "       atomaut eval capture <KEY>",
  "       atomaut eval capture --check <KEY or case folder>",
  "       atomaut eval demo [--out <folder>]",
  RUN_USAGE,
  CALIBRATE_USAGE,
].join("\n");

/** The plan a person copies and edits before a run. */
export const DEFAULT_PLAN_FILE = new URL("default-plan.json", import.meta.url);
/** A command that was refused, and results that are no evidence, exit with this. */
const REFUSED = 2;

/** Loaded only by `capture`, so `compare` and `demo` read no host file and load no plugin. */
const realHost: CaptureHost = async () => {
  const host = await import("./capture/host.ts");
  return host.captureDependencies();
};

/** Loaded only by `run` and `calibrate`. */
const realRunHost: LazyRunHost = async () => {
  const host = await import("./run/host.ts");
  return host.runHost();
};

/**
 * Runs `atomaut eval` and answers its exit code: 0, or 2 for results that are invalid. Stops with a reason on a command or a file it cannot read.
 * @param argv what follows `atomaut eval`
 * @param write where the report is printed
 * @param hosts what `capture` (`hosts.host`), and `run` and `calibrate` (`hosts.runHost`), read and write with
 * @param hosts.host what `capture` reads and writes with
 * @param hosts.runHost what `run` reads and runs with
 */
export function evalCommand(argv: readonly string[], write: Writer, { host = realHost, runHost = realRunHost }: Hosts = {}): number | Promise<number> {
  const [name, ...rest] = argv;
  if (name === "run" && rest.length > 0) return refusingLater(async () => runCommand(rest, runHost, write));
  if (name === "calibrate") return refusingLater(async () => calibrateCommand(rest, runHost, write));
  if (name === "capture") return refusingLater(async () => capture(rest, write, await host()));
  if (name === "compare") return refusing(() => compare(optionsOf(rest, ["results", "plan", "out"]), write));
  if (name === "demo") return refusing(() => demo(optionsOf(rest, ["out"]), write));
  throw new CommandStopError(USAGE, REFUSED);
}

const refusal = (error: unknown): CommandStopError => new CommandStopError(`REFUSED: ${(error as Error).message}\n${USAGE}`, REFUSED, { cause: error });

function refusing(run: Command): number {
  try {
    return run();
  } catch (error) {
    throw refusal(error);
  }
}

async function refusingLater(run: LaterCommand): Promise<number> {
  try {
    return await run();
  } catch (error) {
    throw refusal(error);
  }
}

function optionsOf(argv: readonly string[], names: readonly (keyof EvalOptions)[]): EvalOptions {
  const options = Object.fromEntries(names.map((name) => [name, { type: "string" as const }]));
  return parseArgs({ args: [...argv], options, allowPositionals: false }).values as EvalOptions;
}

/** Captures the ticket `argv` names, or with `--check` reads one case back, printing through `write`. `dependencies` is what is read and written. */
async function capture(argv: readonly string[], write: Writer, dependencies: CaptureDependencies): Promise<number> {
  const { values, positionals } = parseArgs({ args: [...argv], options: { check: { type: "string" } }, allowPositionals: true });
  if (positionals.length !== (values.check === undefined ? 1 : 0)) throw new Error("capture needs one ticket key, or --check with one case");
  if (values.check !== undefined) return check(values.check, write, dependencies);
  const { folder, redactions } = await captureCase(positionals[0], dependencies);
  write(`captured ${folder}, ${redactions} matches redacted\n${checkCase(folder, dependencies.leakPatterns)}`);
  return 0;
}

/** Prints through `write` the report on the case `named` by its ticket key, under `stateDir`, or by its folder, held to `leakPatterns`. */
function check(named: string, write: Writer, { stateDir, leakPatterns }: CaptureDependencies): number {
  const folder = named.includes("/") ? named : join(casesDirectory(stateDir), named);
  write(checkCase(folder, leakPatterns));
  return 0;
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
