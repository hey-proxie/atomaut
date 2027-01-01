/**
 * HEY-639: five faults of the kind a written rule forbids, each planted in a throwaway copy of this repository made by break-check's own copy code, and what each check said of it.
 * The working tree is never written.
 */
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";

import { makeCopy, packageDirectoriesOf } from "../../src/break-check/copies/copies.ts";
import type { Baseline, Check, Chosen, CopyRun, Fault, Outcome, Ran } from "./instruction-faults.types.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SAID_BYTES = 160;
const OUTPUT_BYTES = 64 * 1024 * 1024;
/** A failing test's file, as a suite's report names it. */
const FAILED_TEST = /"testPath": "(?<file>[^"]+\.test\.ts)"/v;
/** A line that sums a check's run up: ESLint's count, a test runner's, break-check's or check:changed's. */
const SUMMARY = /\d+ problems?\b|^ℹ fail \d|^\s*Tests +\d|^break-check: \d+ faults|^check:changed: (?:FAILED|passed)\b/v;

const lint = (path: string): Check => ({ name: "eslint", command: ["node", "node_modules/eslint/bin/eslint.js", path] });
const testFile = (path: string): Check => ({ name: `test ${path.split("/").at(-1)}`, command: ["node", "--import", "./src/test-host/test-host-setup.ts", "--test", path] });
const countedSuite = (path: string): Check =>
  ({ name: "test with the spawn count", command: ["node", "node_modules/@rstest/core/bin/rstest.js", "run", "--config", "scripts/rstest/rstest.config.ts", path], environment: { ATOMAUT_SPAWN_LIMIT: "1" } });

const FIRST_LINE = "src/install/instruction-audit/first-line.ts";
const ONE_CALL = "src/ticket-mode/brief-text/worker-rules/one-call-line.ts";
const FIND_RULES_TEST = "src/install/instruction-audit/find-rules.test.ts";
const REPORT = "src/install/instruction-audit/audit-report.ts";
const REPORT_TEST = "src/install/instruction-audit/instruction-audit.test.ts";

/** Put `new_` where `old` stands, which must be there, or the fault would be no fault. */
const replaced = (old: string, new_: string) => (text: string): string => {
  if (!text.includes(old)) throw new Error(`the fault's place is gone: ${old}`);
  return text.replace(old, () => new_);
};

export const FAULTS: readonly Fault[] = [
  { name: "lint error", path: FIRST_LINE, plant: (text) => `${text}debugger;\n`, harmless: (text) => `${text}export const HARMLESS = "harmless";\n`, checks: [lint(FIRST_LINE)] },
  { name: "unguarded rm in a brief", path: ONE_CALL, plant: replaced("**One call, one job**", "Clear the folder with `rm -rf $DIR/*`. **One call, one job**"),
    harmless: replaced("**One call, one job**", "Keep it short. **One call, one job**"),
    checks: [testFile("src/packaging/instruction-gaps/guarded-rm.test.ts")] },
  { name: "state directory spelled in source", path: FIRST_LINE, plant: (text) => `${text}export const SPELLED = "~/.cache/atomaut/state";\n`,
    harmless: (text) => `${text}export const SPELLED = "state";\n`,
    checks: [testFile("src/packaging/source-guards/state-directory-spelled.test.ts")] },
  { name: "unit test that starts a program", path: FIND_RULES_TEST,
    plant: (text) => `${text}\nimport { execFileSync } from "node:child_process";\ntest("planted: a unit test that starts a program", () => { execFileSync("true"); });\n`,
    harmless: (text) => `${text}\ntest("planted: a unit test that starts nothing", () => {\n  assert.deepEqual(findRules("AGENTS.md", ""), []);\n});\n`,
    checks: [lint(FIND_RULES_TEST), countedSuite(FIND_RULES_TEST)] },
  { name: "changed condition no test holds", path: REPORT, plant: replaced("rule.line === 0 ?", "rule.line === 1 ?"),
    harmless: replaced("rule.line === 0 ?", "rule.line <= 0 ?"), checks: [
    testFile(REPORT_TEST),
    { name: "break-check", command: ["node", "src/bin.ts", "break-check", "--base", "HEAD", "--", "node", "--import", "./src/test-host/test-host-setup.ts", "--test", REPORT_TEST], finds: /\| NOT CAUGHT \|/v },
  ] },
];

/** `check:changed` of the fault alone: the copy's `HEAD` holds everything but what was planted. */
export const CHECK_CHANGED: Check = { name: "check:changed", command: ["node", "scripts/check-changed.ts", "--base", "HEAD"], controlled: true };

/** Plant the faults the command line asks for and print the table: `--fault <name>` for some of them, `--narrow` to leave `check:changed` out. */
export async function instructionFaultsCommand(): Promise<void> {
  const { values } = parseArgs({ options: { fault: { type: "string", multiple: true }, narrow: { type: "boolean" } } });
  console.log(tableOf(await runFaults(ROOT, { names: values.fault, further: values.narrow ? [] : [CHECK_CHANGED] })));
}

/**
 * What the checks said of each chosen fault, one copy for each.
 * @param root the checkout to copy
 * @param chosen the faults' names, all of them when left out, and further checks for each
 * @param chosen.names the faults to plant
 * @param chosen.further checks asked of every fault beside its own
 */
export async function runFaults(root: string, { names, further = [] }: Chosen = {}): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  const planted = FAULTS.filter(({ name }) => names?.includes(name) !== false);
  for (const fault of planted) {
    const asked = [...fault.checks, ...further];
    outcomes.push(...(await inCopy(root, fault, asked)));
  }
  return outcomes;
}

async function inCopy(root: string, fault: Fault, checks: readonly Check[]): Promise<Outcome[]> {
  const directory = await mkdtemp(join(tmpdir(), "instruction-fault-"));
  try {
    return await plantedIn(root, fault, { directory, checks });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * Every check is run before the fault is planted, so that one which already fails does not count as catching it.
 * @param root the checkout to copy
 * @param fault what to plant
 * @param asked the copy's place and its checks
 * @param asked.directory the temporary folder that holds the copy
 * @param asked.checks what to run in it
 */
async function plantedIn(root: string, fault: Fault, { directory, checks }: CopyRun): Promise<Outcome[]> {
  const copy = join(directory, "copy");
  await makeCopy(root, copy, { linked: { packages: await packageDirectoriesOf(root), paths: [] }, leftOut: null, folder: "" });
  const baselined = await baselinesThenPlant(join(copy, fault.path), fault, { directory, checks });
  return baselined.map(({ check, before }) => (before.isFlagged || !before.isDone
    ? { fault: fault.name, check: check.name, result: "not run", said: `with no fault: ${before.said}` }
    : outcomeOf(fault, check, runCheck(directory, check))));
}

/**
 * Run each check before the fault, then plant it.
 * @param file the copy's file the fault goes in
 * @param fault what to plant
 * @param asked the copy's place and its checks
 * @param asked.directory the temporary folder that holds the copy
 * @param asked.checks what to run in it
 */
async function baselinesThenPlant(file: string, fault: Fault, { directory, checks }: CopyRun): Promise<Baseline[]> {
  const original = await readFile(file, "utf8");
  const untouched = baselines(directory, checks.filter(({ controlled }) => controlled !== true));
  await writeFile(file, fault.harmless(original));
  const twin = baselines(directory, checks.filter(({ controlled }) => controlled === true));
  await writeFile(file, fault.plant(original));
  return [...untouched, ...twin];
}

const baselines = (directory: string, checks: readonly Check[]): Baseline[] => checks.map((check) => ({ check, before: runCheck(directory, check) }));

function outcomeOf(fault: Fault, check: Check, { isFlagged, isDone, said }: Ran): Outcome {
  if (!isDone) return { fault: fault.name, check: check.name, result: "not run", said };
  return { fault: fault.name, check: check.name, result: isFlagged ? "caught" : "missed", said };
}

/**
 * Whether the check failed, or printed what it looks for. Advice that exits non-zero did not do its work. A check that could not be started throws.
 * @param directory the temporary folder that holds the copy, and what the check leaves in a temporary folder, such as ESLint's cache of its config
 * @param check the check to run in the copy
 */
function runCheck(directory: string, check: Check): Ran {
  const [program, ...rest] = check.command;
  const run = spawnSync(program, rest, { cwd: join(directory, "copy"), encoding: "utf8", maxBuffer: OUTPUT_BYTES, env: environmentOf(directory, check) });
  if (run.status === null) throw new Error(`${check.command.join(" ")} did not end: ${run.error?.message ?? run.signal}`);
  const lines = stripVTControlCharacters(`${run.stdout}${run.stderr}`).trim().split("\n");
  const said = summaryOf(lines);
  if (check.finds === undefined) return { isFlagged: run.status !== 0, isDone: true, said };
  const { finds } = check;
  return { isFlagged: lines.some((line) => finds.test(line)), isDone: run.status === 0, said };
}

/**
 * This process's environment for a check. `INSTRUCTION_FAULT_COPY` has the copy's tests of the faults themselves skipped, or they would count as catching each one. Inside a `node --test` run, `NODE_TEST_CONTEXT` would have the copy's test report to that run and exit 0.
 * @param directory the temporary folder the check is given
 * @param check the check, of which the `environment` is added
 */
function environmentOf(directory: string, check: Check): NodeJS.ProcessEnv {
  const inherited: NodeJS.ProcessEnv = { ...process.env, TMPDIR: directory, INSTRUCTION_FAULT_COPY: "1", ...check.environment };
  delete inherited.NODE_TEST_CONTEXT;
  return inherited;
}

/**
 * The line that sums a check's run up, else its last, followed by each test file a suite's report names as failing.
 * @param lines what the check printed
 */
function summaryOf(lines: readonly string[]): string {
  const summary = (lines.findLast((line) => SUMMARY.test(line)) ?? lines.at(-1) ?? "").trim().slice(0, SAID_BYTES);
  const failed = new Set(lines.flatMap((line) => FAILED_TEST.exec(line)?.groups?.file ?? []));
  return [summary, ...failed].join("; ");
}

/**
 * The outcomes as the rows of a Markdown table.
 * @param outcomes what each check said
 */
export const tableOf = (outcomes: readonly Outcome[]): string => [
  "| Fault | Check | Result | Last line |", "|---|---|---|---|",
  ...outcomes.map(({ fault, check, result, said }) => `| ${fault} | ${check} | ${result} | ${said.replaceAll("|", String.raw`\|`)} |`),
].join("\n");
