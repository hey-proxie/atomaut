/**
 * Makes a case ready once for all its trials: its task tree with its dependencies, and its held-out tests kept where no builder can see them.
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Git } from "../../run-eval/sandbox.types.ts";
import { nameOf } from "../../run-eval/ticket-place.ts";
import type { CaseInput, CasePlaces, CaseProblem, DependencyPlaces, HeldOutTests, Prepared, RunContext, TaskBranch, TreeSource, Wall } from "./run.types.ts";
import { makeTaskTree } from "./task-tree.ts";
import { inWall } from "./wall.ts";

const INSTALLS: readonly (readonly [string, readonly string[]])[] = [
  ["pnpm-lock.yaml", ["pnpm", "install", "--frozen-lockfile", "--ignore-scripts", "--ignore-pnpmfile"]],
  ["package-lock.json", ["npm", "ci", "--ignore-scripts"]],
  ["yarn.lock", ["yarn", "install", "--frozen-lockfile", "--ignore-scripts"]],
];
const INSTALL_MS = 15 * 60_000;

const problem = (outcome: CaseProblem["outcome"], reason: string): CaseProblem => ({ outcome, reason });

/**
 * Makes a case ready for its trials under the run's work folder. A case that cannot be is answered with why, and its trials are recorded as not judged.
 * @param input the case
 * @param context what every trial of the run shares
 */
export async function prepareCase(input: CaseInput, context: RunContext): Promise<Prepared> {
  const short = shortOf(input);
  if (short !== null) return short;
  const folder = join(context.work, "cases", input.key);
  const places = { tree: join(folder, "tree"), folder, context };
  const branch = `eval/${input.key.toLowerCase()}`;
  const commit = taskCommit(input, branch, places);
  return typeof commit === "string" ? readyWith(input, { commit, branch }, places) : commit;
}

/** Why a case cannot be run as captured, by its `repository`, `preWorkCommit`, `check` and `testsDiff`, or null. */
function shortOf({ repository, preWorkCommit, check, testsDiff }: CaseInput): CaseProblem | null {
  if (repository === null || preWorkCommit === null) return problem("missing-revision", "the case names no pre-work commit");
  if (check === null) return problem("not-started", "the case has no check recipe");
  return testsDiff === "" ? problem("not-started", "the case has no held-out test") : null;
}

/** The one commit of the task tree made at `tree` on `branch`, from `preWorkCommit` of `repository` as the host of `context` reads it, or why it could not be. */
function taskCommit({ repository, preWorkCommit }: CaseInput, branch: string, { tree, context }: CasePlaces): string | CaseProblem {
  try {
    return treeFrom({ repository: repository as string, sha: preWorkCommit as string, branch }, { tree, context });
  } catch (error) {
    const [why] = (error as Error).message.split("\n", 1);
    return problem("missing-revision", `the pre-work commit ${(preWorkCommit as string).slice(0, 12)} could not be read: ${why}`);
  }
}

/** Makes the task tree at `tree` from the commit `sha` of `repository`, as the host of `context` reads it, on `branch`, and answers its one commit. */
function treeFrom({ repository, sha, branch }: TreeSource, { tree, context }: Pick<CasePlaces, "tree" | "context">): string {
  return makeTaskTree(context.git, { source: context.host.sourceOf(repository, sha), sha, folder: tree, branch });
}

/** The ready case of `input` and the commit and branch `made` for it: the held-out tests are read from the bare task tree of `places`, and only then are its dependencies installed. */
async function readyWith(input: CaseInput, made: TaskBranch, places: CasePlaces): Promise<Prepared> {
  const held = heldOutTests(input, places);
  if ("reason" in held) return held;
  const refused = await installDependencies(places);
  return refused ?? { input, tree: places.tree, ...made, heldOut: held.folder, removed: held.removed };
}

/** The test files as the merged work left them, made by applying the held-out `testsDiff` to a copy of the task tree, and the ones it removed. `places` is where that is done. */
function heldOutTests({ testsDiff }: CaseInput, places: CasePlaces): HeldOutTests | CaseProblem {
  const applied = join(places.folder, "applied");
  if (!isApplied(testsDiff, applied, places)) return problem("not-started", "the held-out tests do not apply to the pre-work commit");
  const paths = [...new Set(testsDiff.matchAll(/^diff --git a\/(\S+) b\/(\S+)/gm).flatMap(([, before, after]) => [before, after]))];
  const held = join(places.folder, "held-out");
  mkdirSync(held, { recursive: true });
  const kept = paths.filter((path) => existsSync(join(applied, path)));
  for (const path of kept) keep(join(applied, path), join(held, path));
  return { folder: held, removed: paths.filter((path) => !kept.includes(path)) };
}

/** Whether `testsDiff` applies to a copy, made in `applied`, of the `tree` in the case's `folder`, with the git of `context`. */
function isApplied(testsDiff: string, applied: string, { tree, folder, context }: CasePlaces): boolean {
  const diff = join(folder, "tests.diff");
  cpSync(tree, applied, { recursive: true, verbatimSymlinks: true });
  writeFileSync(diff, testsDiff);
  return isAccepted(context.git, diff, applied);
}

/** Whether git, run by `run`, applies the patch file `diff` in `applied`. */
function isAccepted(run: Git, diff: string, applied: string): boolean {
  try {
    run(["apply", "--whitespace=nowarn", diff], applied);
    return true;
  } catch {
    return false;
  }
}

function keep(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { verbatimSymlinks: true });
}

/** Installs the dependencies of `tree` inside a sandbox of `folder` that reaches the registry, before any builder runs, with a store of the folder's own, started by `context`. Answers why it could not, or null. */
export async function installDependencies({ folder, tree, context }: DependencyPlaces): Promise<CaseProblem | null> {
  const found = INSTALLS.find(([lockfile]) => existsSync(join(tree, lockfile)));
  if (found === undefined) return null;
  const [, command] = found;
  const ran = await context.launch(inWall(installWall(folder, tree, context), command, INSTALL_MS));
  return ran.status === 0 ? null : problem("not-started", `installing the dependencies of ${nameOf(tree)} failed: ${command.join(" ")}`);
}

/** The sandbox of an install: it writes the case's `folder`, starts in `tree` and reads the programs of its `toolchain`. */
function installWall(folder: string, tree: string, { toolchain }: Pick<RunContext, "toolchain">): Wall {
  const home = join(folder, "home");
  mkdirSync(home, { recursive: true });
  const environment = { ...toolchain.environment, ...storeEnvironment(folder), HOME: home, PATH: toolchain.path.join(":"), CI: "1" };
  return { writable: folder, readable: toolchain.readable, cwd: tree, network: true, environment };
}

/**
 * Where the packages of a case are stored, as the package managers read it from their environment. A trial is told the same place, so its package manager takes the installed tree as it is.
 * @param caseFolder the folder the case was made ready in
 */
export function storeEnvironment(caseFolder: string): Record<string, string> {
  const store = join(caseFolder, "store");
  return { npm_config_store_dir: store, pnpm_config_store_dir: store };
}
