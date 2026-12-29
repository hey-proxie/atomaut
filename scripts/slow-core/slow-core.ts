/**
 * Usage: `node scripts/slow-core/slow-core.ts --base <rev> [--choose-only]` or `--files <a,b>`, with `[--root <checkout>] [--core <n>]`. The CI job `slow-core` (HEY-441).
 *
 * It runs the end-to-end test files a change affects a second and third time, slowly, and fails when a result or the number of programs started depends on speed.
 * EXIT 0 green, 1 red. `--choose-only` prints the chosen files, one a line, and needs no installed package.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { sandboxGitEnvironment } from "../../src/lib/git-environment.ts";
import { startLeased } from "../../src/suite-slots/leased-start.ts";
import { holdSuiteSlot } from "../../src/suite-slots/suite-slot-hold-program.ts";
import { loadSources } from "../rstest/import-graph.ts";
import { checkFiles } from "./check.ts";
import { chooseFiles } from "./choose.ts";
import { ENDS_ON_TIME } from "./ends-on-time.ts";
import { runFiles } from "./run.ts";

const MODULE_FILE = /^(src|plugins|scripts|ui\/src)\/.*\.(ts|tsx|mjs)$/;
const STARTS_MODULES = /^(package\.json|\.github\/.+|(plugins\/[^/]+\/)?host\/.+)$/;
/** Three and a half minutes of test runs, which leaves the job's limit of five minutes its checkout and install. */
const BUDGET_MS = 210_000;

const { values } = parseArgs({
  options: {
    root: { type: "string", default: "." },
    base: { type: "string" },
    files: { type: "string" },
    core: { type: "string" },
    "choose-only": { type: "boolean", default: false },
  },
});
const root = resolve(values.root);

const linesOfGit = (argv: string[]): string[] => execFileSync("git", argv, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" }).split("\0").filter(Boolean);

/** The first core this process may run on. */
const firstAllowedCore = (): number => Number(/^Cpus_allowed_list:\s*(\d+)/m.exec(readFileSync("/proc/self/status", "utf8"))?.[1] ?? 0);

async function main(): Promise<number> {
  const files = filesAsked();
  if (!values["choose-only"]) return check(files);
  for (const file of files) console.log(file);
  return 0;
}

function filesAsked(): string[] {
  if (values.files !== undefined) return values.files.split(",").filter(Boolean);
  if (values.base === undefined) throw new Error("slow-core: give --base <rev> or --files <a,b>");
  return chosenSince(values.base);
}

/** The files the change since `base` affects. */
function chosenSince(base: string): string[] {
  const changed = linesOfGit(["diff", "--name-only", "--no-renames", "-z", base]);
  const tracked = linesOfGit(["ls-files", "-z"]);
  const sources = loadSources(root, tracked.filter((path) => MODULE_FILE.test(path)));
  const startedBy = loadSources(root, tracked.filter((path) => STARTS_MODULES.test(path))).map((source) => source.raw).join("\n");
  return chooseFiles({ root, changed, sources, startedBy });
}

async function check(files: readonly string[]): Promise<number> {
  if (files.length === 0) {
    console.log("slow-core: the change affects no end-to-end test file");
    return 0;
  }
  return (await startLeased({ name: "slow-core" })) ?? await checkInSlot(files);
}

/** {@link check} of `files` in a suite slot of this process. */
async function checkInSlot(files: readonly string[]): Promise<number> {
  const onTime = new Set(files.filter((file) => Object.hasOwn(ENDS_ON_TIME, file)));
  await holdSuiteSlot({ label: `slow-core (${root})` });
  const core = values.core === undefined ? firstAllowedCore() : Number(values.core);
  const isGreen = await checkFiles({ root, files, onTime, core, budgetMs: BUDGET_MS, run: runFiles, say: (line) => console.log(line) });
  console.log(isGreen ? "slow-core: green" : "slow-core: red");
  return isGreen ? 0 : 1;
}

process.exitCode = await main();
