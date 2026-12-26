/**
 * EVERY LINT COMMAND CI'S `lint` JOB RUNS IS ONE `check:changed` RUNS TOO (HEY-449). A worker that is told "passed" opens a ready pull request, so a lint step added to CI alone turns it red.
 *
 * A command is resolved, through `package.json`'s scripts, to the ESLint config it lints with, and that config must be one the arguments `check:changed` builds name. A command that cannot be
 * resolved is a problem, never passed over. Each check is also run on a copy with the thing it checks broken.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { stagesOf } from "../../../scripts/check-changed-program.ts";
import type { CheckPlan } from "../../../scripts/check-plan.types.ts";
import { eslintArguments, eslintEntryOf } from "../../../scripts/lint-cache.ts";
import { typedLintCommand } from "../../../scripts/typed-lint.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Step, Workflow } from "./ci-lint-job.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(`${REPO}${path}`, "utf8");
const ci = parse(read(".github/workflows/ci.yml")) as Workflow;
const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;

const DEFAULT_CONFIG = "eslint.config.ts";
/** The actions that set the job up. Any other action may be a linter. */
const SETUP_ACTIONS = /^(?:actions\/checkout|actions\/setup-node|pnpm\/action-setup)@/;
/** The shell commands of the job that lint nothing. */
const NOT_A_LINT = /^(?:fi$|(?:set|exit|echo|git diff|pnpm install|if \[) )/;

const configOf = (args: string): string => /(?:^| )(?:--config|-c)[ =](\S+)/.exec(args)?.[1] ?? DEFAULT_CONFIG;

/** The configs `check:changed` lints with, read from the arguments its two lint stages build. */
function checkedConfigs(): Set<string> {
  const untyped = eslintArguments({ root: REPO, eslintEntry: eslintEntryOf(REPO), targets: ["src"] }, "key", null);
  return new Set([configOf(untyped.join(" ")), configOf(typedLintCommand(REPO, ["src"], {}).args.join(" "))]);
}

/** The commands of the shell text `run`, one for each line or operator, without the words that only start another. */
const commandsOf = (run: string): string[] =>
  run.split(/\n|&&|\|\||;|\|/).map((command) => command.trim().replace(/^(?:then |else )?(?:[A-Z_]+=\S* )*(?:xargs (?:-\S+ )*)?/, "")).filter((command) => command !== "" && !command.startsWith("#"));

/** The ESLint configs `command` lints with, or null for one that cannot be resolved. `known` is `package.json`'s scripts. */
function configsOf(command: string, known: Record<string, string>): string[] | null {
  const script = /^npm run (\S+)(?: -- (.*))?$/.exec(command);
  if (script !== null) return configsOfScript(`${known[script[1]] ?? "unknown"} ${script[2] ?? ""}`.trim(), known);
  if (/^node scripts\/lint\.ts(?: |$)/.test(command)) return [configOf(command)];
  return /^(?:npx )?eslint(?: |$)/.test(command) ? [configOf(command)] : null;
}

function configsOfScript(text: string, known: Record<string, string>): string[] | null {
  const each = commandsOf(text).map((command) => configsOf(command, known));
  return each.includes(null) ? null : each.flatMap((configs) => configs ?? []);
}

function commandProblems(command: string, known: Record<string, string>): string[] {
  const configs = configsOf(command, known);
  if (configs === null) return [`cannot tell what \`${command}\` lints with`];
  return configs.filter((config) => !checkedConfigs().has(config)).map((config) => `\`${command}\` lints with ${config}, which check:changed does not`);
}

function stepProblems(step: Step, known: Record<string, string>): string[] {
  if (step.run === undefined) return SETUP_ACTIONS.test(step.uses ?? "") ? [] : [`the action ${step.uses} may lint what check:changed does not`];
  return commandsOf(step.run).filter((command) => !NOT_A_LINT.test(command)).flatMap((command) => commandProblems(command, known));
}

const lintProblems = (workflow: Workflow, known = scripts): string[] => (workflow.jobs.lint?.steps ?? []).flatMap((step) => stepProblems(step, known));

/** A copy of the workflow with `step` added to its `lint` job. */
function withStep(step: Step): Workflow {
  const edited = structuredClone(ci);
  edited.jobs.lint.steps?.push(step);
  return edited;
}

test("every lint command of CI's lint job is one check:changed runs", () => {
  assert.deepEqual(lintProblems(ci), []);
  const resolved = (ci.jobs.lint.steps ?? []).flatMap((step) => commandsOf(step.run ?? "")).flatMap((command) => configsOf(command, scripts) ?? []);
  assert.deepEqual(resolved, ["eslint.config.ts", "eslint.types.config.ts", "eslint.config.ts"]);
  assert.deepEqual([...checkedConfigs()], ["eslint.config.ts", "eslint.types.config.ts"]);
});

test("check:changed holds a stage for each of the two", () => {
  const plan: CheckPlan = { base: "0".repeat(40), changed: [], lint: { kind: "files", files: [] }, tests: { kind: "selected", tests: [], unreached: [] }, suite: 0 };
  const names = stagesOf(temporaryDirectory("ci-lint-commands-"), plan).map((stage) => stage.name);
  assert.deepEqual(names.filter((name) => name.startsWith("lint")), ["lint", "lint:types"]);
});

test("a lint step added to CI alone is a problem, on a copy", () => {
  const css = { ...scripts, "lint:css": "stylelint src" };
  assert.match(lintProblems(withStep({ run: "npm run lint:css" }), css).join("\n"), /npm run lint:css/);
  assert.match(lintProblems(withStep({ run: "npx stylelint src" })).join("\n"), /npx stylelint src/);
  assert.match(lintProblems(withStep({ run: "npx eslint --config other.config.ts src" })).join("\n"), /lints with other\.config\.ts/);
  assert.match(lintProblems(withStep({ run: "npm run lint -- --config other.config.ts" })).join("\n"), /lints with other\.config\.ts/);
  assert.match(lintProblems(withStep({ run: "npm run lint:missing" })).join("\n"), /cannot tell/);
  assert.match(lintProblems(withStep({ run: "npm run lint:types && npx stylelint src" })).join("\n"), /npx stylelint src/);
  assert.match(lintProblems(withStep({ run: "set -euo pipefail\nbiome check ." })).join("\n"), /biome check/);
  assert.match(lintProblems(withStep({ uses: "super-linter/super-linter@v8" })).join("\n"), /super-linter/);
});
