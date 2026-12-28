/**
 * library: run a CANARY test, written at run time, the way a test run of this repository starts one -- under rstest or under `node --test` with the
 * preload -- for the guards of what the runner gives a test (`src/packaging/tests-isolation/tests-never-reach-the-real-host.test.ts`, `named-project-tree*.e2e.test.ts`)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { CanaryShell, ChildRun, RunnerEntries } from "./canary-run-fixture.types.ts";

export type { ChildRun } from "./canary-run-fixture.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const CONFIG_PATH = join(REPO, "scripts", "rstest", "rstest.config.ts");
/** The root suite's own config, or `undefined` in a layout that holds no `scripts/`. */
const rootModule = existsSync(CONFIG_PATH) ? await import(pathToFileURL(CONFIG_PATH).href) : undefined;
const rootEntries: RunnerEntries | undefined = rootModule?.default;
/** The `node --import` entry of the runner. */
export const PRELOAD = pathToFileURL(join(REPO, "src", "test-host/test-host-setup.ts")).href;
/** Why a case that needs the root suite's config is skipped, or `undefined` when the config is there. */
export const NO_ROOT_CONFIG = rootEntries === undefined ? "scripts/rstest/rstest.config.ts is not laid out beside this file (ci.yml's agentOrg job copies no scripts/)" : undefined;

/** `body` as the one test of a run in `shell` under the root suite's `globalSetup` and `setupFiles`. */
export function canaryUnderRootRunner(shell: CanaryShell, body: string): ChildRun {
  return canaryUnderRstest(shell, body, `include: ["*.fixture.test.ts"], globals: true, ${entriesUnder(REPO, rootEntries)}`);
}

/** The `globalSetup` and `setupFiles` of `entries` as config text, their paths read from `base`. */
export function entriesUnder(base: string, entries: RunnerEntries | undefined): string {
  const real = (paths: string[] = []) => JSON.stringify(paths.map((path) => resolve(base, path)));
  return `globalSetup: ${real(entries?.globalSetup)}, setupFiles: ${real(entries?.setupFiles)}`;
}

/** Run rstest in `shell` on a canary whose one test is `body`, under a config that holds `settings`. */
export function canaryUnderRstest(shell: CanaryShell, body: string, settings: string): ChildRun {
  writeFileSync(join(shell.dir, "canary.fixture.test.ts"), `test("canary", async () => { ${body} });`);
  writeFileSync(join(shell.dir, "rstest.config.ts"), `export default { root: ${JSON.stringify(shell.dir)}, pool: { type: "forks" }, ${settings} };`);
  return runNode(shell, shell.dir, [rstestEntry(REPO), "run", "--config", join(shell.dir, "rstest.config.ts")]);
}

/** `body` as the one test of `node --import ./src/test-host/test-host-setup.ts --test <file>` in `shell`. */
export function canaryUnderNodeTest(shell: CanaryShell, body: string): ChildRun {
  const canary = join(shell.dir, "canary.test.ts");
  writeFileSync(canary, `import { test } from "node:test";\ntest("canary", async () => { ${body} });`);
  return runNode(shell, shell.dir, ["--import", PRELOAD, "--test", canary]);
}

/** Run node with `arguments_` in `cwd` and with the shell's `env`. */
export function runNode({ env }: CanaryShell, cwd: string, arguments_: string[]): ChildRun {
  const child = spawnSync(process.execPath, arguments_, { cwd, env, encoding: "utf8" });
  assert.equal(child.error, undefined, `the child run did not start: ${child.error?.message}`);
  return { status: child.status, output: `${child.stdout}${child.stderr}` };
}

/** The nearest `rstest` at or above `from`: CI may install it at a monorepo's root. */
function rstestEntry(from: string): string {
  const entries = ancestorsOf(from).map((directory) => join(directory, "node_modules", "@rstest", "core", "bin", "rstest.js"));
  const found = entries.find((entry) => existsSync(entry));
  if (found === undefined) throw new Error("no rstest above this repository");
  return found;
}

/**
 * The folder itself, then each folder above it, up to the root.
 * @param directory the folder to start from
 */
function ancestorsOf(directory: string): string[] {
  const ancestors = [directory];
  for (let parent = dirname(directory); parent !== ancestors.at(-1); parent = dirname(parent)) ancestors.push(parent);
  return ancestors;
}
