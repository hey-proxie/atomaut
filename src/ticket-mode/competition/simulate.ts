/**
 * The offline trial of the competition's rules: one simulated run of each case, then the strategy compared with the ordinary one on made-up trials.
 * No model runs, no program starts and no money is spent, and every line says so.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { compareResults } from "../../ticket-eval/compare-results.ts";
import { planHash } from "../../ticket-eval/plan.ts";
import type { RunPlan } from "../../ticket-eval/plan.types.ts";
import { renderJson, renderMarkdown, renderSummary } from "../../ticket-eval/report.ts";
import type { ArmName, Results, Trial } from "../../ticket-eval/results.types.ts";
import type { Built, Result } from "./competition.types.ts";
import { built, failing, LIMITS, picks, play } from "./fakes.ts";
import type { Played, Scenario } from "./fakes.types.ts";
import { SCENARIOS } from "./scenarios.ts";
import type { CaseGroup, Made, Print } from "./simulate.types.ts";

/** Written down before any trial is made. A doubled build always breaks the default plan's 20% cost limit, so this one allows 250%. */
export const PLAN: RunPlan = { version: 1, primaryMetric: "held-out-pass-rate", minimumImprovement: 0.1, minimumCases: 20, trialsPerCase: 1, maxMedianCostRise: 2.5 };

/** What the one ordinary run is taken to cost and take, with either strategy. */
const ORDINARY = { usd: 1, wallMs: 600_000, tokens: 200_000 };

/** What marks the results as no real run. */
const SIMULATED = { version: 1, mode: "simulated", model: "no model (simulated)", effort: "none" } as const;

/** The made-up cases: how many, and what each builder does on them. The ordinary run does what builder a does. */
const CASES: readonly CaseGroup[] = [
  { count: 20, builds: [built("a", 40), built("b", 60)] },
  { count: 8, builds: [failing("a", 40), built("b", 60)] },
  { count: 12, builds: [failing("a", 40), failing("b", 60)] },
];

/**
 * Prints the trial. `--out <folder>` keeps the plan, the results and the report there; without it they are written to a temporary folder and removed.
 * @param argv the command's arguments
 * @param write what prints
 */
export async function simulateCommand(argv: readonly string[], write: Print): Promise<number> {
  const { values } = parseArgs({ args: [...argv], options: { out: { type: "string" } } });
  const scratch = mkdtempSync(join(tmpdir(), "atomaut-competition-"));
  try {
    write(await trialText(scratch, values.out ?? join(scratch, "kept")));
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** What the trial prints, made in the folder `scratch`, with the comparison's files in `out`. */
async function trialText(scratch: string, out: string): Promise<string> {
  const lines = [...(await caseLines(scratch)), "", ...(await comparisonLines(out, scratch))];
  return `${lines.map((line) => `[simulated] ${line}`.trimEnd()).join("\n")}\n`;
}

/** One line for each scenario, each played in a folder of its own under `scratch`. */
async function caseLines(scratch: string): Promise<string[]> {
  const lines = await Promise.all(SCENARIOS.map(async (scenario) => lineOf(scenario, await playedIn(scratch, scenario))));
  return [`Each case, with ${LIMITS.reviewers} reviewers and at most $${LIMITS.maxUsd} unless the case says otherwise:`, ...lines];
}

function playedIn(scratch: string, scenario: Scenario): Promise<Played> {
  const folder = join(scratch, scenario.name);
  mkdirSync(folder);
  return play(scenario, folder);
}

/** The line of a scenario, by its `name` and what it `shows`, and of what was played: the `result`, `cost` and `programs`. */
function lineOf({ name, shows }: Scenario, { result, cost, programs }: Played): string {
  return `- ${name}: ${shows} -> ${resultText(result)}; programs started: ${programs.length}, spent: $${cost.usd.toFixed(2)}`;
}

/** A `result` in one phrase: its kind, the winner's name and the reason. */
const resultText = (result: Result): string => `${result.kind}${result.kind === "winner" ? ` ${result.candidate}` : ""} (${result.reason})`;

/**
 * Writes the plan to `out`, then the trials of both strategies and their report, and answers the report with each strategy's outcomes and total cost.
 * @param out where the plan, the results and the report are written
 * @param scratch an empty folder for the competitions' records
 */
async function comparisonLines(out: string, scratch: string): Promise<string[]> {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "plan.json"), `${JSON.stringify(PLAN, null, 2)}\n`);
  const results = await resultsOf(scratch);
  const comparison = compareResults(results, PLAN);
  writeFileSync(join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
  writeFileSync(join(out, "report.md"), renderMarkdown(comparison));
  writeFileSync(join(out, "report.json"), renderJson(comparison));
  return [...totalLines(results), "", ...renderSummary(comparison).trimEnd().split("\n")];
}

function totalLines({ trials }: Results): string[] {
  return ([["baseline", "ordinary"], ["candidate", "competitive"]] as const).map(([arm, strategy]) => {
    const own = trials.filter((trial) => trial.arm === arm);
    const passed = own.filter(({ outcome }) => outcome === "passed").length;
    const usd = own.reduce((sum, { costUsd }) => sum + (costUsd as number), 0);
    return `The ${strategy} strategy: ${passed} of ${own.length} cases passed, $${usd.toFixed(2)} in all`;
  });
}

/** The made-up trials of both strategies, one for each case. The competitive ones come from playing the rules, each in a folder under `scratch`. */
async function resultsOf(scratch: string): Promise<Results> {
  const trials = await playedTrials(scratch);
  return {
    ...SIMULATED,
    planSha: planHash(PLAN),
    baseline: { ref: "ordinary", sha: "a".repeat(40) },
    candidate: { ref: "competitive", sha: "b".repeat(40) },
    cases: trials.map(([{ case: name }]) => name),
    trials: trials.flat(),
  };
}

/** Every case's two trials, each competition played in a folder under `scratch`. */
function playedTrials(scratch: string): Promise<Trial[][]> {
  const builds = CASES.flatMap((group) => Array.from({ length: group.count }, () => group.builds));
  return Promise.all(builds.map((of, index) => trialsOf(scratch, `case-${String(index + 1).padStart(2, "0")}`, of)));
}

/**
 * A case's two trials, ordinary and competitive.
 * @param scratch the folder the competition's record goes under
 * @param name the case
 * @param builds what each builder does on it
 */
async function trialsOf(scratch: string, name: string, builds: readonly [Built, Built]): Promise<Trial[]> {
  const played = await playedIn(scratch, { name, shows: name, builds, reviews: () => picks("b") });
  return [ordinaryTrial(name, builds[0]), competitiveTrial(name, played)];
}

/** The ordinary strategy's trial of the case `name`, which does what this `build` does. */
function ordinaryTrial(name: string, build: Built): Trial {
  const isPassed = build.kind === "built" && build.isCheckPassed;
  return trialOf(name, "baseline", { isPassed, costUsd: ORDINARY.usd, tokens: ORDINARY.tokens, wallMs: ORDINARY.wallMs });
}

/** The trial of the case `name`: the competition's own `cost` and `elapsedMs`, and the ordinary run's when its `result` has one follow. A case that went to a person passed nothing. */
function competitiveTrial(name: string, { result, cost, elapsedMs }: Played): Trial {
  const runs = result.kind === "winner" || result.kind === "ordinary" ? 1 : 0;
  const used = { costUsd: cost.usd + runs * ORDINARY.usd, tokens: cost.tokens + runs * ORDINARY.tokens, wallMs: elapsedMs + runs * ORDINARY.wallMs };
  return trialOf(name, "candidate", { isPassed: result.kind === "winner", ...used });
}

/**
 * A trial of a case in one arm. Both arms of a case share its task commit.
 * @param name the case
 * @param arm which strategy ran it
 * @param made whether it passed, and what it used
 * @param made.isPassed whether it passed
 * @param made.costUsd its dollars
 * @param made.tokens its tokens
 * @param made.wallMs its time
 */
function trialOf(name: string, arm: ArmName, { isPassed, costUsd, tokens, wallMs }: Made): Trial {
  const taskCommit = name.slice("case-".length).padStart(40, "0");
  const ending = { outcome: isPassed ? ("passed" as const) : ("failed" as const), interventions: isPassed ? 0 : 1 };
  return { case: name, arm, trial: 1, reason: null, taskCommit, checks: {}, ...ending, costUsd, tokens, wallMs };
}
