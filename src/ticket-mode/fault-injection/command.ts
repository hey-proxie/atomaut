// @ts-check
import type { CommandResult, ScenarioChoice } from "./command.types.ts";
import { runScenario, SCENARIOS } from "./scenarios.ts";
import type { Scenario } from "./scenarios.types.ts";
import { report, stuckOf } from "./stuck-runs.ts";
import type { ScenarioResult } from "./stuck-runs.types.ts";

/** The exit code for `results`: 1 when any run is stuck with no reason shown or any check after a recovery is breached, else 0. PURE. */
export const exitCodeOf = (results: readonly ScenarioResult[]): 0 | 1 => (results.some((result) => stuckOf(result).length > 0 || result.violations.length > 0) ? 1 : 0);

/**
 * Runs the scenarios `names` asks for, one after another, and answers the report and the exit code.
 * @param names the scenario names to run, in the order given; none or empty runs every scenario
 * @param scenarios the scenarios that can be run and that a name is matched against
 */
export async function faultInjection(names: readonly string[] | undefined, scenarios: readonly Scenario[] = SCENARIOS): Promise<CommandResult> {
  const picked = chosenScenarios(names, scenarios);
  if ("unknown" in picked) {
    return { stdout: "", stderr: `fault-injection: no scenario named ${picked.unknown.join(", ")}; the scenarios are ${scenarios.map(({ name }) => name).join(", ")}\n`, code: 2 };
  }
  const results: ScenarioResult[] = [];
  for (const scenario of picked.chosen) results.push(await runScenario(scenario));
  return { stdout: report(results), stderr: "", code: exitCodeOf(results) };
}

/**
 * The scenarios `names` asks for, in the command's order, every one when none is named; or the names it does not know. PURE.
 * @param names the scenario names asked for, or none
 * @param scenarios the scenarios that names are matched against
 */
export function chosenScenarios(names: readonly string[] | undefined, scenarios: readonly Scenario[] = SCENARIOS): ScenarioChoice {
  if (names === undefined || names.length === 0) return { chosen: [...scenarios] };
  const unknown = names.filter((name) => scenarios.every((scenario) => scenario.name !== name));
  return unknown.length > 0 ? { unknown } : { chosen: scenarios.filter(({ name }) => names.includes(name)) };
}
