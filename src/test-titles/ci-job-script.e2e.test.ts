// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs the `test-titles` job's own `run` steps over a throwaway repository, with stand-ins for `gh` and `npm` first on PATH; nothing reaches GitHub or a registry
/** HEY-356: the `test-titles` job's scripts, run as the runner runs them, so a broken body read, copy, install or condition turns this red. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { sandboxGitEnvironment } from "../lib/git-env.ts";
import { skipUnlessProgram } from "../lib/needs-program.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "the stand-in gh applies the step's --jq filter with it");

interface Step { run?: string; if?: string; env?: Record<string, string> }

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const ci = parse(readFileSync(`${REPO}.github/workflows/ci.yml`, "utf8")) as { jobs: Record<string, { steps: Step[] }> };
const TYPESCRIPT = dirname(createRequire(import.meta.url).resolve("typescript/package.json"));
const EXPRESSIONS: Record<string, string> = { "${{ github.token }}": "a-token", "${{ github.repository }}": "owner/repo", "${{ github.event.pull_request.number }}": "7" };

type Run = Readonly<{ event?: string; body?: string | null; apiFails?: boolean }>;

/** Whether the job is green, what it printed, and whether it laid the tool out. */
type Outcome = Readonly<{ ok: boolean; out: string; laidOut: boolean }>;

/**
 * Runs the job's `run` steps for one event, stopping at the first that fails, as a job does.
 * @param run the event and what the API answers
 * @returns what came of the job
 */
function runJob(run: Run): Outcome {
  const runner = runnerFor(run);
  const event = run.event ?? "pull_request";
  let out = "";
  const ok = ci.jobs["test-titles"]!.steps.filter((step) => step.run !== undefined && runsOn(step.if, event)).every((step) => {
    const ran = runStep(step, runner);
    out += ran.out;
    return ran.ok;
  });
  return { ok, out, laidOut: existsSync(join(runner.temp, "test-titles")) };
}

/** Where the job's steps run: the merge checkout, the stand-ins' folder and the runner's scratch folder. */
type Runner = Readonly<{ checkout: string; bin: string; temp: string }>;

/** The job only reads its checkout, so one serves every run. */
let checkout: string | undefined;

function runnerFor(run: Run): Runner {
  const runner = { checkout: (checkout ??= mergeCheckout()), bin: temporaryDirectory("test-titles-bin-"), temp: temporaryDirectory("test-titles-runner-") };
  writeStandIns(runner.bin, run);
  return runner;
}

/**
 * One step, as the runner starts a `run:` with no `shell:`.
 * @param step a step of the job that has a script
 * @param runner where it runs
 * @returns whether it passed, and what it printed
 */
function runStep(step: Step, runner: Runner): { ok: boolean; out: string } {
  const { checkout, bin, temp } = runner;
  const path = [bin, dirname(process.execPath), process.env.PATH].join(delimiter);
  const env = { ...sandboxGitEnvironment(), ...environmentOf(step), PATH: path, RUNNER_TEMP: temp, GITHUB_WORKSPACE: checkout };
  const ran = spawnSync("bash", ["-e", "-c", step.run!], { cwd: checkout, env, encoding: "utf8" });
  return { ok: ran.status === 0, out: `${ran.stdout}${ran.stderr}` };
}

const environmentOf = (step: Step): Record<string, string> =>
  Object.fromEntries(Object.entries(step.env ?? {}).map(([name, value]) => [name, EXPRESSIONS[value] ?? assert.fail(`unfilled expression ${value}`)]));

/**
 * Whether a step runs on `event`. Only the two condition forms the job uses are understood, so an unreadable one is never read as true.
 * @param condition the step's `if:`, absent for a step that always runs
 * @param event the event name
 */
function runsOn(condition: string | undefined, event: string): boolean {
  if (condition === undefined) return true;
  const [, operator, literal] = /^github\.event_name (==|!=) '([a-z_]+)'$/.exec(condition) ?? [];
  if (operator === undefined) throw new Error(`cannot evaluate the condition ${condition}`);
  return operator === "==" ? event === literal : event !== literal;
}

/**
 * A repository checked out at a pull request's merge commit, as the job's checkout leaves it: the first parent is `main`, the second loses the title `two`.
 * The check's own modules are committed on `main`, from this checkout.
 */
function mergeCheckout(): string {
  const dir = temporaryDirectoryForFile("test-titles-job-");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir, env: sandboxGitEnvironment() });
  const commit = (tests: string) => {
    writeFileSync(join(dir, "src", "a.test.ts"), tests);
    git("add", "-A");
    git("commit", "-q", "-m", "change");
  };
  git("init", "-q", "-b", "main");
  cpSync(`${REPO}src/test-titles`, join(dir, "src", "test-titles"), { recursive: true, filter: (path) => !path.endsWith(".test.ts") });
  mkdirSync(join(dir, "src", "lib"));
  cpSync(`${REPO}src/lib/git-env.ts`, join(dir, "src", "lib", "git-env.ts"));
  commit(`test("one", f);\ntest("two", f);\n`);
  git("checkout", "-q", "-b", "change");
  commit(`test("one", f);\n`);
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge", "change");
  return dir;
}

/**
 * The stand-ins: `gh` answers the one read of the pull request through the step's own `--jq` filter, and `npm` installs only the `typescript` range the job names, from this checkout.
 * @param bin the folder they are written into, with the files they read
 * @param run what the API answers
 * @param run.body the body the API holds
 * @param run.apiFails whether the read fails
 */
function writeStandIns(bin: string, { body = null, apiFails = false }: Run): void {
  writeFileSync(join(bin, "pull.json"), JSON.stringify({ body }));
  writeFileSync(join(bin, "gh"), `#!/bin/bash
[ "${apiFails}" = true ] && { echo "gh: HTTP 502" >&2; exit 1; }
[ "$1 $2 $3" = "api repos/owner/repo/pulls/7 --jq" ] || { echo "unexpected gh call: $*" >&2; exit 99; }
jq -r "$4" "${join(bin, "pull.json")}"
`);
  writeFileSync(join(bin, "npm"), `#!/bin/bash
case " $* " in *" install "*" typescript@^6.0.3 "*) mkdir -p node_modules && ln -s "${TYPESCRIPT}" node_modules/typescript ;; *) echo "unexpected npm call: $*" >&2; exit 99 ;; esac
`);
  for (const name of ["gh", "npm"]) chmodSync(join(bin, name), 0o755);
}

test("HEY-356: the job's script is red on a pull request that loses a title and has an empty body", { skip: NEEDS_JQ }, () => {
  for (const body of [null, ""]) assertNamesTheLoss(runJob({ body }));
});

test("HEY-356: the job's script reads the live body, and is green when its line matches and red when it does not", { skip: NEEDS_JQ }, () => {
  const matching = runJob({ body: "Why.\r\n\r\nTests-removed: 1 -- the feature is gone\r\n" });
  assert.equal(matching.ok, true, matching.out);
  assert.match(matching.out, /green: 1 test title\(s\) are gone, and the body says why: the feature is gone$/m);
  const wrong = runJob({ body: "Tests-removed: 2 -- wrong" });
  assert.equal(wrong.ok, false, wrong.out);
  assert.match(wrong.out, /the body says 2 test title\(s\) are removed, and the check counts 1/);
});

test("HEY-356: a body that cannot be read fails the job before anything is compared", { skip: NEEDS_JQ }, () => {
  const { ok, out } = runJob({ apiFails: true });
  assert.equal(ok, false, out);
  assert.match(out, /HTTP 502/);
  assert.doesNotMatch(out, /gone:|green:|red:/);
});

test("HEY-356: a merge queue or push run compares nothing and is green", { skip: NEEDS_JQ }, () => {
  for (const event of ["merge_group", "push"]) assertComparesNothing(runJob({ event, apiFails: true }));
});

function assertNamesTheLoss({ ok, out, laidOut }: Outcome): void {
  assert.equal(ok, false, out);
  assert.equal(laidOut, true);
  assert.match(out, /^gone: src\/a\.test\.ts: two$/m);
  assert.match(out, /^Tests-removed: 1 -- <why>$/m);
}

function assertComparesNothing({ ok, out, laidOut }: Outcome): void {
  assert.equal(ok, true, out);
  assert.equal(laidOut, false, "only a pull request's run lays the tool out");
  assert.match(out, /the pull request's own run decided/);
}
