/**
 * Every check is also run on a copy with the thing it checks broken, since a check that passes on everything would pass the real files too.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ESLint, type Linter } from "eslint";
import { parse } from "yaml";
import untypedRun from "../../../eslint.config.ts";
import typedRun from "../../../eslint.types.config.ts";
import { LINT_TARGETS } from "../../../scripts/lint-cache.ts";
import type { BumpedTools, Job, Lock, Pins, Step, Workflow } from "./ci-lint-job.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(`${REPO}${path}`, "utf8");

/**
 * The packages whose version the lint job must install exactly as reviewed. The test names them and never their versions: a Dependabot bump moves the manifest and the lockfile
 * together and passes; a hand edit of one side, a range, or a missing entry does not.
 */
const LINT_TOOLS = ["eslint", "typescript-eslint", "@hey-proxie/clean-code-lint", "eslint-plugin-jsdoc", "eslint-plugin-unicorn", "eslint-plugin-package-json"] as const;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
/**
 * The lint tools that have no published home yet, so they are pinned by a tarball committed under `vendor/`: the file name carries the version, and the lockfile
 * records its integrity. @hey-proxie/clean-code-lint is one until it is published to npm.
 */
const VENDORED_LINT_TOOLS: ReadonlySet<string> = new Set(["@hey-proxie/clean-code-lint"]);
/**
 * The name `npm pack` gives the tarball of the tool `name`, without its version: `@scope/tool` is `scope-tool`.
 * @param name the lint tool's package name
 */
const tarballName = (name: string): string => name.replace("@", "").replace("/", "-");
/**
 * The pattern of a vendored pin for the tool `name`: `file:vendor/<tarball name>-<version>.tgz`.
 * @param name the lint tool's package name
 */
const vendoredPin = (name: string): RegExp => new RegExp(String.raw`^file:vendor/${tarballName(name)}-[0-9][\w.+-]*\.tgz$`);
/** What a failure of the pin or lockfile check says the invariant is, and how a lint tool's version moves. */
const LINT_PIN_INVARIANT = `the lint job installs a reviewed ESLint tree from the lockfile. So each of ${LINT_TOOLS.join(", ")} is in devDependencies with an exact version (no range), `
  + "and pnpm-lock.yaml's root importer has that same specifier and resolves exactly that version. The version itself is free to move: it moves in a Dependabot pull request, "
  + "or by hand in package.json and pnpm-lock.yaml together.";
/** The pnpm `release.yml` pins: the lint job uses the same one, so a lockfile means one thing in both places. */
const PNPM_RELEASE = /pnpm-version: (\S+)/.exec(read(".github/workflows/release.yml"))?.[1] ?? "";

/**
 * The `lint` job's steps. `runs` is the whole run text of every step, so a check reads a step's command wherever it sits.
 * @param ci the parsed `ci.yml`
 */
const lintJobOf = (ci: Workflow): Job => ci.jobs.lint ?? {};
const runsOf = (job: Job): string[] => (job.steps ?? []).map((step) => step.run ?? "");

/**
 * The `lint` job exists, runs on every event `ci.yml` triggers on (no `if:`), installs from the frozen lockfile with no lifecycle scripts, and runs `npm run lint`.
 * A count in the ignore list that is too high fails only the pull request that changes its file: two pull requests that each lower one count make it too high together, and the merge queue must not stop on that.
 * It installs from the lockfile so the ESLint tree is the one that was reviewed.
 * @param ci the parsed `ci.yml`
 */
function lintJobProblems(ci: Workflow): string[] {
  if (!ci.jobs.lint) return ["ci.yml has no `lint` job"];
  const job = lintJobOf(ci);
  const problems: string[] = [];
  if (job.if !== undefined) problems.push(`the lint job has an \`if:\` (${job.if}), so it does not run on every event`);
  const runs = runsOf(job);
  if (runs.every((run) => !(/^pnpm install --frozen-lockfile\b/m.test(run) && /--ignore-scripts\b/.test(run)))) {
    problems.push("the lint job does not install with `pnpm install --frozen-lockfile --ignore-scripts`, so the ESLint tree is not the reviewed one");
  }
  if (runs.every((run) => !/^npm run lint -- --pass-on-unpruned-suppressions$/m.test(run))) problems.push("the lint job does not run `npm run lint -- --pass-on-unpruned-suppressions`");
  if (runs.every((run) => !/^npm run lint:types$/m.test(run))) problems.push("the lint job does not run `npm run lint:types`, so no rule that needs types is run");
  const changed = (job.steps ?? []).find((step) => /git diff [^\n]*HEAD\^1 HEAD[\s\S]*npx eslint(?![^\n]*unpruned)/.test(step.run ?? ""));
  if (changed?.if !== "github.event_name == 'pull_request'") problems.push("no step holds a pull request, and only a pull request, to the ignore list's counts of the files it changes");
  const depth = (job.steps ?? []).find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.["fetch-depth"];
  if (depth !== 2) problems.push(`the lint job checks out at depth ${depth}, so the step that compares with the base (HEAD^1) has no base`);
  if (job.env?.PNPM_VERSION !== PNPM_RELEASE) problems.push(`the lint job's pnpm is not the ${PNPM_RELEASE} that release.yml pins`);
  return problems;
}

/**
 * The typed run is made also when the first lint failed (HEY-449), so that one red run shows the errors of both: after a successful install, and not in a cancelled run. No lint step may
 * `continue-on-error`, so the job still fails.
 * @param ci the parsed `ci.yml`
 */
function typedRunProblems(ci: Workflow): string[] {
  const steps = lintJobOf(ci).steps ?? [];
  const problems: string[] = [];
  const install = steps.find((step) => step.run?.startsWith("pnpm install ") === true);
  if (install?.id !== "install") problems.push("the install step has no id `install`, so the typed run cannot ask how it ended");
  const typed = steps.find((step) => /^npm run lint:types$/m.test(step.run ?? ""));
  if (typed?.if !== "${{ !cancelled() && steps.install.outcome == 'success' }}") problems.push(`the typed run's \`if:\` is ${typed?.if}, so a failed first lint hides its errors`);
  const lenient = steps.filter((step) => /\b(?:npm run lint|npx eslint)\b/.test(step.run ?? "") && step["continue-on-error"] !== undefined);
  if (lenient.length > 0) problems.push("a lint step has `continue-on-error`, so the job can pass with a lint error");
  return problems;
}

/**
 * `gate` needs the `lint` job, and its script reads that job's result, the same way it reads the others.
 * @param ci the parsed `ci.yml`
 */
function gateProblems(ci: Workflow): string[] {
  const problems: string[] = [];
  const needs = ci.jobs.gate?.needs;
  if (!Array.isArray(needs) || !needs.includes("lint")) problems.push("gate does not need the `lint` job");
  const script = (ci.jobs.gate?.steps ?? []).map((step) => step.run ?? "").join("\n");
  if (!script.includes("${{ needs.lint.result }}")) problems.push("gate's script does not read the lint job's result");
  return problems;
}

/**
 * The lint script (A11-307): `scripts/lint.ts`, which runs ESLint through a cache keyed by the config, the lockfile and the plugin versions. The scope it lints is `LINT_TARGETS`, held below to the scope
 * `eslint.config.ts` covers, with `plugins/` (A11-158), which holds no `.ts` file until the first bundled atomaut plugin lands, so an unmatched pattern is no error, and `ui/` (A11-188), the UI package's `.ts`, `.tsx` and `.astro`.
 */
const LINT_SCRIPT = "node scripts/lint.ts";
/** The run of the rules that need types: the same source files, with no cache, by a config of its own. */
const TYPED_LINT_SCRIPT = /^TSESTREE_SINGLE_RUN=true eslint --no-config-lookup --config eslint\.types\.config\.ts --concurrency \d+ src plugins scripts ui eslint\.config\.ts$/;
const LINT_SCOPE = ["src", "scripts", "plugins", "ui", "package.json", "eslint.config.ts"];

/**
 * Each lint tool is in `devDependencies` with an EXACT specifier (no `^`, no `~`), and the lint script runs the scope `eslint.config.ts` covers.
 * @param pins the parsed `package.json`
 */
function pinProblems(pins: Pins): string[] {
  const problems: string[] = [];
  for (const name of LINT_TOOLS) {
    const range = pins.devDependencies?.[name];
    if (range === undefined) problems.push(`${name} is not in devDependencies`);
    else if (VENDORED_LINT_TOOLS.has(name)) problems.push(...vendoredProblems(name, range));
    else if (!EXACT_VERSION.test(range)) problems.push(`${name} is ${range} in devDependencies, a range and not an exact version`);
  }
  if (pins.scripts?.lint !== LINT_SCRIPT) problems.push(`the lint script is ${JSON.stringify(pins.scripts?.lint)}, not \`${LINT_SCRIPT}\``);
  if (!TYPED_LINT_SCRIPT.test(pins.scripts?.["lint:types"] ?? "")) problems.push(`the lint:types script is ${JSON.stringify(pins.scripts?.["lint:types"])}, not ESLint with eslint.types.config.ts over every source folder`);
  if (JSON.stringify(LINT_TARGETS) !== JSON.stringify(LINT_SCOPE)) problems.push(`the lint script lints ${LINT_TARGETS.join(" ")}, not ${LINT_SCOPE.join(" ")}`);
  return problems;
}

/**
 * What is wrong with a vendored lint tool's pin `range`: not a `file:vendor/<name>-<version>.tgz` specifier for `name`, or a tarball that is not in the tree.
 * @param name the lint tool's package name
 * @param range the tool's pin in `devDependencies`
 */
function vendoredProblems(name: string, range: string): string[] {
  if (!vendoredPin(name).test(range)) return [`${name} is ${range} in devDependencies, not a file:vendor/${tarballName(name)}-<version>.tgz tarball`];
  return existsSync(`${REPO}${range.slice("file:".length)}`) ? [] : [`${name}'s tarball ${range.slice("file:".length)} is not in the tree`];
}

/**
 * The lockfile agrees with the manifest on each lint tool: the same specifier, resolved to exactly that version. The install the lint job makes is the one that was reviewed.
 * A tool missing from the manifest is named by `pinProblems`, so it is not reported here.
 * pnpm writes the peer suffix into `version` (`8.71.2(eslint@10.13.0)(typescript@6.0.3)`), so only the part before the first `(` is the version.
 * @param lock the parsed `pnpm-lock.yaml`
 * @param pins the parsed `package.json`
 */
function lockProblems(lock: Lock, pins: Pins): string[] {
  const devDependencies = lock.importers?.["."]?.devDependencies ?? {};
  return LINT_TOOLS.flatMap((name) => {
    const declared = pins.devDependencies?.[name];
    if (declared === undefined) return [];
    const entry = devDependencies[name];
    if (!entry) return `pnpm-lock.yaml does not list ${name}`;
    const resolved = entry.version.split("(", 1)[0];
    if (entry.specifier !== declared) return `pnpm-lock.yaml has ${name} at specifier ${entry.specifier}, but package.json declares ${declared}`;
    return resolved === declared ? [] : `pnpm-lock.yaml resolves ${name} to ${entry.version}, not the declared ${declared}`;
  });
}

const ci = parse(read(".github/workflows/ci.yml")) as Workflow;
const pins = JSON.parse(read("package.json")) as Pins;
const lock = parse(read("pnpm-lock.yaml")) as Lock;
const clone = <T>(value: T): T => structuredClone(value);
/**
 * A copy of the workflow whose `job` steps have `from` replaced by `to` in each `run`.
 * @param job the job whose steps are edited
 * @param from the text, or pattern, replaced in each `run`
 * @param to the text that replaces it
 */
const editedRun = (job: "lint" | "gate", from: string | RegExp, to: string): Workflow => {
  const edited = clone(ci);
  edited.jobs[job].steps = edited.jobs[job].steps?.map((step) => ({ ...step, run: step.run?.replace(from, () => to) }));
  return edited;
};

test("the real files pass every lint check: the lint job, gate, the pins and the lockfile", () => {
  assert.deepEqual(lintJobProblems(ci), []);
  assert.deepEqual(gateProblems(ci), []);
  assert.deepEqual(typedRunProblems(ci), []);
  assert.deepEqual(pinProblems(pins), [], LINT_PIN_INVARIANT);
  assert.deepEqual(lockProblems(lock, pins), [], LINT_PIN_INVARIANT);
});

test("the lint job check sees each thing it checks, broken on a copy", () => {
  const noJob = clone(ci);
  delete noJob.jobs.lint;
  assert.notDeepEqual(lintJobProblems(noJob), []);

  const conditional = clone(ci);
  conditional.jobs.lint.if = "github.event_name == 'pull_request'";
  assert.match(lintJobProblems(conditional).join("\n"), /`if:`/);

  const floating = editedRun("lint", "--frozen-lockfile", "");
  assert.match(lintJobProblems(floating).join("\n"), /frozen-lockfile/);

  const noScripts = editedRun("lint", " --ignore-scripts", "");
  assert.match(lintJobProblems(noScripts).join("\n"), /frozen-lockfile --ignore-scripts/);

  const noRun = editedRun("lint", /^npm run lint -- .*$/m, "echo skipped");
  assert.match(lintJobProblems(noRun).join("\n"), /npm run lint/);

  const noTypedRun = editedRun("lint", "npm run lint:types", "echo skipped");
  assert.match(lintJobProblems(noTypedRun).join("\n"), /npm run lint:types/);

  const strictEverywhere = editedRun("lint", " -- --pass-on-unpruned-suppressions", "");
  assert.match(lintJobProblems(strictEverywhere).join("\n"), /--pass-on-unpruned-suppressions/);

  const nobodyPrunes = editedRun("lint", "npx eslint", "npx eslint --pass-on-unpruned-suppressions");
  assert.match(lintJobProblems(nobodyPrunes).join("\n"), /ignore list's counts/);

  const inTheQueueToo = clone(ci);
  const queueSteps = inTheQueueToo.jobs.lint.steps ?? [];
  for (const step of queueSteps) delete step.if;
  assert.match(lintJobProblems(inTheQueueToo).join("\n"), /only a pull request/);

  const shallow = clone(ci);
  const shallowSteps = shallow.jobs.lint.steps ?? [];
  for (const step of shallowSteps) delete step.with?.["fetch-depth"];
  assert.match(lintJobProblems(shallow).join("\n"), /has no base/);

  const otherPnpm = clone(ci);
  otherPnpm.jobs.lint.env = { PNPM_VERSION: "10.0.0" };
  assert.match(lintJobProblems(otherPnpm).join("\n"), /pnpm/);
});

/**
 * A copy of the workflow whose `lint` steps that `run` matches are changed by `change`.
 * @param run the run text of the steps to change
 * @param change what each of them gets
 */
function withStepsChanged(run: RegExp, change: Partial<Step>): Workflow {
  const edited = clone(ci);
  edited.jobs.lint.steps = edited.jobs.lint.steps?.map((step) => (run.test(step.run ?? "") ? { ...step, ...change } : step));
  return edited;
}

test("the typed run check sees a step a failed lint would skip, an install with no id, and a lint error let through, on a copy", () => {
  assert.match(typedRunProblems(withStepsChanged(/^npm run lint:types$/, { if: undefined })).join("\n"), /hides its errors/);
  assert.match(typedRunProblems(withStepsChanged(/^npm run lint:types$/, { if: "always()" })).join("\n"), /hides its errors/);
  assert.match(typedRunProblems(withStepsChanged(/^pnpm install /, { id: undefined })).join("\n"), /no id `install`/);
  for (const run of [/^npm run lint --/, /^npm run lint:types$/, /npx eslint/]) assert.match(typedRunProblems(withStepsChanged(run, { "continue-on-error": true })).join("\n"), /continue-on-error/, String(run));
});

/**
 * What a lint run sets `prefer-default-parameters` to for one file.
 * @param config the run's config
 * @param path the file, from the repository's root
 */
async function defaultParametersIn(config: Linter.Config[], path: string) {
  const settled = await new ESLint({ cwd: REPO, overrideConfigFile: true, baseConfig: config }).calculateConfigForFile(path) as Linter.Config | undefined;
  return settled?.rules?.["unicorn/prefer-default-parameters"];
}

test("the run that reads types has prefer-default-parameters on at full strength in every source folder, and the other run leaves it off", async () => {
  const sources = ["src/work-gate.ts", "plugins/github/index.ts", "scripts/lint.ts", "ui/src/api/session-cache.ts"];
  const levels = await Promise.all(sources.map(async (path) => [path, await defaultParametersIn(typedRun, path), await defaultParametersIn(untypedRun as Linter.Config[], path)]));
  assert.deepEqual(levels, sources.map((path) => [path, [2, { checkFallbackExpressions: true }], undefined]));
});

test("the gate check sees a gate that does not need lint, and one that does not read its result, on a copy", () => {
  const notNeeded = clone(ci);
  notNeeded.jobs.gate.needs = ["suite", "typecheck", "changeset", "release-dry-run"];
  assert.match(gateProblems(notNeeded).join("\n"), /does not need/);

  const notRead = editedRun("gate", "${{ needs.lint.result }}", "success");
  assert.match(gateProblems(notRead).join("\n"), /does not read/);
});

/**
 * `10.13.0` -> `10.13.1`: a version the real files do not hold, derived so the copies below stay wrong however far a Dependabot update has moved the real ones.
 * @param version a `major.minor.patch` version
 */
const nextPatch = (version: string): string => {
  const [major, minor, patch] = version.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
};

/** The manifest and lockfile as one Dependabot update leaves them: every published lint tool moved one patch, on both sides. A vendored one has no Dependabot to move it. */
const bumpedTogether = (): BumpedTools => {
  const bumpedPins = clone(pins);
  const bumpedLock = clone(lock);
  const movedTools = LINT_TOOLS.filter((tool) => !VENDORED_LINT_TOOLS.has(tool));
  for (const name of movedTools) bumpTool(name, bumpedPins, bumpedLock);
  return { pins: bumpedPins, lock: bumpedLock };
};

function bumpTool(name: string, bumpedPins: Pins, bumpedLock: Lock): void {
  const next = nextPatch(pins.devDependencies?.[name] ?? "");
  Object.assign(bumpedPins, { devDependencies: { ...bumpedPins.devDependencies, [name]: next } });
  const entry = bumpedLock.importers["."].devDependencies?.[name];
  if (entry) Object.assign(entry, { specifier: next, version: entry.version.replace(/^[^(]+/, () => next) });
}

test("a patch bump of every lint tool, in the manifest and the lockfile together, passes", () => {
  const bumped = bumpedTogether();
  assert.notDeepEqual(bumped.pins.devDependencies, pins.devDependencies);
  assert.deepEqual(pinProblems(bumped.pins), []);
  assert.deepEqual(lockProblems(bumped.lock, bumped.pins), []);
});

test("the pin check sees a range, a missing tool, and a lint script over another scope, on a copy", () => {
  const floating = clone(pins);
  floating.devDependencies = { ...floating.devDependencies, eslint: `^${pins.devDependencies?.eslint}` };
  assert.match(pinProblems(floating).join("\n"), /eslint is \^\d+\.\d+\.\d+ in devDependencies, a range/);

  const missing = clone(pins);
  delete missing.devDependencies?.["typescript-eslint"];
  assert.match(pinProblems(missing).join("\n"), /typescript-eslint is not in devDependencies/);

  const otherScope = clone(pins);
  otherScope.scripts = { ...otherScope.scripts, lint: "eslint src" };
  assert.match(pinProblems(otherScope).join("\n"), /lint script/);
});

const withPin = (pin: string): Pins => ({ ...clone(pins), devDependencies: { ...pins.devDependencies, "@hey-proxie/clean-code-lint": pin } });

test("a vendored lint tool is pinned by a tarball in vendor/, and a range, another path or a missing file is refused, on a copy", () => {
  assert.match(pinProblems(withPin("^0.1.0")).join("\n"), /not a file:vendor\/hey-proxie-clean-code-lint-<version>\.tgz tarball/);
  assert.match(pinProblems(withPin("file:elsewhere/hey-proxie-clean-code-lint-0.1.0.tgz")).join("\n"), /not a file:vendor/);
  assert.match(pinProblems(withPin("file:vendor/hey-proxie-clean-code-lint-9.9.9.tgz")).join("\n"), /is not in the tree/);
});

test("the lockfile check sees a manifest that disagrees with it, a package that resolves to another version, and a missing entry, on a copy", () => {
  const bumped = bumpedTogether();
  assert.match(lockProblems(lock, bumped.pins).join("\n"), /pnpm-lock\.yaml has eslint at specifier .*, but package\.json declares /);

  const drifted = clone(lock);
  const entry = drifted.importers["."].devDependencies?.["typescript-eslint"];
  const drift = nextPatch(pins.devDependencies?.["typescript-eslint"] ?? "");
  if (entry) entry.version = drift;
  assert.match(lockProblems(drifted, pins).join("\n"), new RegExp(`typescript-eslint to ${drift.replaceAll(".", String.raw`\.`)}`));

  const unlisted = clone(lock);
  delete unlisted.importers["."].devDependencies?.["@hey-proxie/clean-code-lint"];
  assert.match(lockProblems(unlisted, pins).join("\n"), /does not list @hey-proxie\/clean-code-lint/);
});
