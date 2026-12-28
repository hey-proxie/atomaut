/**
 * This file is kept apart because its importers must load in a tree with NO node_modules, and `../tree-wide-guard.ts` re-exports the toolchain's marker, a bare specifier.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { blankComments } from "../blank-comments.ts";
import { compareCodeUnits } from "../code-unit-order.ts";
import { sandboxGitEnvironment } from "../git-environment.ts";
import { pnpmCliInvocation } from "../npm-cli-executable.ts";
import type { EnvironmentRecord, GuardCommand, GuardExitAsk, GuardInvocationAsk, GuardListingSeams, GuardReading, GuardRun, GuardRunnerOutput, GuardRunOutcome, GuardRunSeams, GuardSpawn } from "./tree-wide-guard-org-side.types.ts";

/** The marker's specifiers: the toolchain's, and the tool's own declared export a travelling guard may still import. Read off COMMENT-STRIPPED source, so a
 *  specifier spelled in a comment is not a declaration. */
const MARKER_SPECIFIER = /\b(?:from|import)\s*\(?\s*['"](?:@hey-proxie\/toolchain\/lib\/tree-wide-guard|agent-org\/tree-wide-guard)['"]/;
/** Imported is not used: the call is what declares (the product's own distinction, for a canonical helper pulled in and never called). */
const MARKER_CALL = /\bdeclareTreeWideGuard\(/;

/**
 * Every tracked `*.test.ts` of the checkout at `cwd` that declares itself a tree-wide guard, sorted. What stays marked after a project sorts its guards is the population the org runs,
 * and a guard declares its own membership, so the tool names no project file. Discovery reads a checkout that is not the process's cwd, because the toolchain's `walkTree` can only walk cwd.
 * It runs on every pull request, whether or not `ts` ran.
 * @param cwd the checkout to read
 * @param given the git listing and the file read, both defaulted
 * @param given.lsFiles the tracked `*.test.ts` paths, one per line, from `git ls-files` by default
 * @param given.readFile how a path's text is read from the checkout by default
 */
export function treeWideGuardFilesIn(cwd: string, { lsFiles = () => execFileSync("git", ["ls-files", "*.test.ts"], { cwd, encoding: "utf8", env: sandboxGitEnvironment() }),
  readFile = (path: string) => readFileSync(join(cwd, path), "utf8") }: GuardListingSeams = {}): string[] {
  return lsFiles().split("\n").filter(Boolean).filter((path) => doesDeclareTreeWideGuard(readFile(path))).toSorted(compareCodeUnits);
}

/**
 * Does this source import the marker AND call it. Pure, so the positive and the negative control are both a string.
 * Comments are blanked by `../blank-comments.ts`, which reads strings and regex literals, so a `/*` inside one does not hide the marker's call.
 * @param source the test file's text
 */
export function doesDeclareTreeWideGuard(source: string): boolean {
  const code = blankComments(source);
  return MARKER_SPECIFIER.test(code) && MARKER_CALL.test(code);
}

/** How long the guards of one pull request may run. A run that hits it says nothing about the pull request, so it is `not-run`, never `fail`. */
export const GUARD_RUN_TIMEOUT_MS = 10 * 60 * 1000;

/** The runner config a project of this family keeps (the toolchain's `./rstest-config`, which the tool's own tree uses too). Present, the guards run under THE
 *  PROJECT'S runner: measured on a11ign `a73817378`, `node --test` alone fails `criteria-counts-are-not-spelled-out.test.ts` on a `./coverage.js` import that
 *  only the runner's resolver maps to `coverage.ts`, where the same five guards pass 48 tests under rstest. Absent, plain `node --test`. */
export const RSTEST_CONFIG = "scripts/rstest/rstest.config.ts";

/**
 * Run `files` in `cwd` and read the verdict off the runner, not off the files, and refuse the run that ran nothing, which exits 0 and is the vacuity this
 * whole family exists to refuse. Tokens in the host's environment are not passed on (this is a pull request's own test code), nor is `NODE_TEST_CONTEXT`,
 * which makes a nested `node --test` print v8 frames, not a summary.
 *
 * - under rstest, the verdict is the project's `VERDICT pass: N tests in M files` line: absent, `REFUSED` or `fail` is not a pass, and M must be every file;
 * - under `node --test`, which reports a file that registered no test as ONE PASSING test named for the file (`✔ x.test.ts`), `ℹ tests` cannot say a guard
 *   ran, so each file's own line is what is read.
 *
 * `spawn` and `exists` are the seams.
 * @param files the guard files to run, relative to `cwd`
 * @param cwd the checkout the guards run in
 * @param given the environment, the timeout and the seams the run uses, all defaulted
 * @param given.env the environment the run is given, filtered of the host's tokens
 * @param given.timeoutMs how long the run may take before it is `not-run`
 * @param given.spawn runs the command and answers its status and output
 * @param given.exists whether a path exists, to choose the runner
 */
export function runTreeWideGuards(files: string[], cwd: string, { env: environment = process.env, timeoutMs = GUARD_RUN_TIMEOUT_MS, spawn = spawnSync as unknown as GuardSpawn,
  exists = existsSync }: GuardRunSeams = {}): GuardRun {
  const clean = cleanEnvironment(environment);
  const rstest = exists(join(cwd, RSTEST_CONFIG));
  const invocation = guardInvocation({ rstest, files });
  const result = spawn(invocation.command, invocation.args, { cwd, env: clean, encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  const isTimedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  const output = runnerOutputOf({ result, timedOut: isTimedOut, files });
  const { ok, ran, lines } = rstest ? rstestReading(output) : nodeTestReading(output);
  if (!ok && lines.length === 0) lines.push(exitLine({ result, timedOut: isTimedOut }));
  return { ok, lines, ran, timedOut: isTimedOut };
}

function runnerOutputOf({ result, timedOut, files }: GuardRunOutcome): GuardRunnerOutput {
  const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const all = text.split("\n");
  const isSettled = !timedOut && result.error === undefined && result.status === 0;
  return { text, all, settled: isSettled, files };
}

/**
 * The environment `env` with the host's tokens filtered out: this is a pull request's own test code, and no token of the host's is passed on, nor `NODE_TEST_CONTEXT`.
 * @param environment the environment the run is given, before the filter
 */
function cleanEnvironment(environment: EnvironmentRecord) {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !/TOKEN|SECRET|PASSWORD|PAT$|_KEY$|^NODE_TEST_CONTEXT$/i.test(name)));
}

/** How the guards run, per `ask`: under rstest, `pnpm exec rstest run`; under bare `node --test`, the test runner itself over `files`. */
function guardInvocation(ask: GuardInvocationAsk): GuardCommand {
  return ask.rstest ? pnpmCliInvocation(["exec", "rstest", "run", "--config", RSTEST_CONFIG, ...ask.files]) : { command: process.execPath, args: ["--test", ...ask.files] };
}

/** The line said when the runner's output had nothing to read, per `ask`: the exit status, the timing out, and the error's first 160 characters. */
function exitLine(ask: GuardExitAsk): string {
  return `exit ${String(ask.result.status)}${ask.timedOut ? " (timed out)" : ""}${ask.result.error === undefined ? "" : `: ${ask.result.error.message.slice(0, 160)}`}`;
}

function rstestReading({ text, all, settled, files }: GuardRunnerOutput): GuardReading {
  const verdict = /^VERDICT (\w+): (\d+) tests? in (\d+) files?/m.exec(text);
  const ran = Number(verdict?.[2] ?? 0);
  const ok = settled && verdict?.[1] === "pass" && ran >= 1 && Number(verdict?.[3]) === files.length;
  const lines = all.filter((line) => /^(VERDICT|FAIL|✖|\s*(AssertionError|Error))/.test(line)).slice(0, 40);
  if (verdict === null && lines.length === 0) lines.push("no VERDICT line: an unread verdict is not a pass");
  if (settled && !ok && verdict?.[1] === "pass") lines.push(`FAIL: ${ran} test(s) in ${verdict?.[3]} of ${files.length} guard file(s): a guard that ran nothing is not a pass`);
  return { ok, ran, lines };
}

function nodeTestReading({ text, all, settled, files }: GuardRunnerOutput): GuardReading {
  const ran = Number(/^ℹ tests (\d+)$/m.exec(text)?.[1] ?? 0);
  const failed = Number(/^ℹ fail (\d+)$/m.exec(text)?.[1] ?? 0);
  const fileLevel = new Set(all.filter((line) => /^✔ \S+\.[cm]?[jt]s( \(|$)/.test(line)).map((line) => line.slice(2).replace(/ \([\d.]+m?s\)$/, "")));
  const ranNothing = files.filter((file) => [...fileLevel].some((name) => file === name || file.endsWith(`/${name}`) || name.endsWith(`/${file}`)));
  const lines = all.filter((line) => /^(✖|ℹ (tests|pass|fail))/.test(line)).slice(0, 40);
  const ok = settled && failed === 0 && ran >= 1 && ranNothing.length === 0;
  if (settled && failed === 0 && !ok) lines.push(`FAIL: ${ranNothing.length === 0 ? "no test ran" : `${ranNothing.join(", ")} ran nothing`}: a guard that ran nothing is not a pass`);
  return { ok, ran, lines };
}
