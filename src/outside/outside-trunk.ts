#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: the project's trunk jobs (close rows, revert guard, liveness) run from outside the project, behind `outside.trunk` in `.agent-org/decisions.json`
/**
 * The checks are the project's own job scripts, not a second implementation, so a run's verdict is the job's by construction.
 * `parent-recheck-summary` has no copy here: its outside equivalent is `summarizeTestLog` in `trunk-red.ts` and `work-gate/causes/pr-ejected.ts`, and the test run it summarises is the product's and stays.
 */
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decisionSwitchesPath, readSwitches } from "../decisions/decision-provider.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { HOME_CHECKOUT, HOME_SETTINGS, homeProjectDeclaration } from "../project/project-config.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";

/** The key in `.agent-org/decisions.json`. Absent is off; the revert is that key set to `false`, and the project's own jobs run either way. */
export const OUTSIDE_TRUNK_SWITCH = "outside.trunk";
/** The least time between two runs from the host gate; the scheduled workflow and `--force` ignore it. */
export const INTERVAL_MS = 10 * 60_000;
/** Names a file for the state, for a runner that has no host declaration (the scheduled workflow) and keeps the file between runs itself. */
export const STATE_PATH_ENV = "OUTSIDE_TRUNK_STATE";
/** The commits looked at when nothing says how long it has been (a first run, or a runner with no state). */
export const DEFAULT_WINDOW_MINUTES = 60;
const MIN_WINDOW_MINUTES = 30;
const MAX_WINDOW_MINUTES = 24 * 60;
/** Commits asked per run. The rest are not marked answered, so the next run asks them: a run that met a long window stays inside a gate tick's reach. */
export const MAX_SHAS_PER_RUN = 5;
const CHILD_TIMEOUT_MS = 90_000;
/** The exit codes the scripts share: a verdict is 0 or 1, and 2 is "could not ask", which is asked again. */
const CANNOT_ASK = 2;

/** One script, by file name beside this one, and its arguments. */
export type Check = { name: string; script: string; args: string[] };
export type Outcome = { name: string; code: number | null; line: string };
/** `owed` is the commits asked and not answered (a could-not-ask, a timeout, or past the per-run cap), kept by name because the window moves on and would lose them. */
export type OutsideTrunkState = { at: number; checked: Record<string, true>; owed: string[] };
export type OutsideTrunkResult = { ran: false; why: "off" | "paced" | "commits-unreadable" } | { ran: true; outcomes: Outcome[]; skipped: number };
export type OutsideTrunkDeps = {
  switches: Readonly<Record<string, boolean | undefined>>;
  now: number;
  /** Ignore the pacing: the scheduled workflow, and an operator's hand. */
  force?: boolean;
  readState: () => OutsideTrunkState | null;
  writeState: (state: OutsideTrunkState) => void;
  /** The first-parent commits of the project's trunk newer than `windowMinutes`, oldest first, or `null` when they could not be read. */
  commits: (windowMinutes: number) => string[] | null;
  run: (check: Check) => Outcome;
  say: (line: string) => void;
};

/**
 * The commit checks, in the order the job runs them: the revert guard first (pure git), then whether the pull request that produced the commit was tested.
 * @param sha the full hash of the commit to check
 */
export const commitChecks = (sha: string): Check[] => [
  { name: `trunk-revert-guard ${sha.slice(0, 10)}`, script: "trunk/trunk-revert-guard.ts", args: [`--merge=${sha}`] },
  { name: `workflow:liveness ${sha.slice(0, 10)}`, script: "ci/workflow-run-liveness.ts", args: [`--sha=${sha}`] },
];

const here = (script: string): string => fileURLToPath(new URL(`../${script}`, import.meta.url));

/**
 * The first line a child printed, stderr before stdout (a refusal is on stderr), so the line says the verdict and the log keeps the rest.
 * @param text what a child printed, stderr or stdout
 */
const firstLine = (text: string): string => text.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

/**
 * The host gate's call: paced, never throws (a tick that failed here would hold every other order), and silent when the flag is off.
 * @param switches the decision switches, by key
 */
export function outsideTrunkOnHost(switches: Readonly<Record<string, boolean | undefined>>): void {
  try {
    if (outsideTrunkOn(switches)) outsideTrunk(liveDeps({ switches }));
  } catch (err) {
    printDiagnostic(`atomaut: outside-trunk: not run (${firstLine(String(err))})`);
  }
}

/**
 * The live reads: the project's checkout, its repository from the home declaration, and the state file beside the wake ledger.
 * The checks run as children in the project's checkout, because the revert guard reads its git and the board liveness reads its workflow files; they are children because the scripts end in `process.exit`.
 * @param over the values that replace the live reads, for a test or an operator
 */
export function liveDeps(over: Partial<Pick<OutsideTrunkDeps, "switches" | "force" | "say">> = {}): OutsideTrunkDeps {
  const say = over.say ?? printDiagnostic;
  return {
    switches: over.switches ?? readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: say, state: processState, read: readFileSync }),
    force: over.force, now: Date.now(), say,
    readState: () => readStateFrom(outsideTrunkStatePath, say),
    writeState: (state) => writeStateTo(outsideTrunkStatePath, state, say),
    commits: commitsSince,
    run: runCheck,
  };
}

const outsideTrunkStatePath = (): string => process.env[STATE_PATH_ENV] ?? stateEntryPath("outside-trunk");

const readStateFrom = (statePath: () => string, say: (line: string) => void): OutsideTrunkState | null => {
  const text = readStateText(statePath, say);
  if (text === null) return null;
  const state = parseStateText(text);
  if (state !== undefined) return state;
  say("outside-trunk: the state file is not a state, so it runs as a first run");
  return null;
};

const readStateText = (statePath: () => string, say: (line: string) => void): string | null => {
  try {
    return readFileSync(statePath(), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") say(`outside-trunk: the state could not be read (${firstLine(String(err))}), so it runs as a first run`);
    return null;
  }
};

const parseStateText = (text: string): OutsideTrunkState | undefined => {
  try {
    return stateOf(JSON.parse(text) as Partial<OutsideTrunkState>);
  } catch {
    return undefined;
  }
};

const stateOf = (parsed: Partial<OutsideTrunkState>): OutsideTrunkState | undefined => {
  if (typeof parsed.at !== "number" || typeof parsed.checked !== "object" || parsed.checked === null) return undefined;
  return { at: parsed.at, checked: parsed.checked, owed: Array.isArray(parsed.owed) ? parsed.owed.filter((sha): sha is string => typeof sha === "string") : [] };
};

const writeStateTo = (statePath: () => string, state: OutsideTrunkState, say: (line: string) => void): void => {
  try {
    saveStateAt(statePath(), state);
  } catch (err) {
    say(`outside-trunk: the state could not be written (${firstLine(String(err))}), so the next run asks the same commits again`);
  }
};

const saveStateAt = (path: string, state: OutsideTrunkState): void => {
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state));
};

const commitsSince = (minutes: number): string[] | null => {
  try {
    return commitLinesSince(new Date(Date.now() - minutes * 60_000).toISOString());
  } catch {
    return null;
  }
};

const commitLinesSince = (since: string): string[] => {
  const out = execFileSync("git", ["log", "--first-parent", "--reverse", "--format=%H", `--since=${since}`, "origin/main"], { cwd: HOME_CHECKOUT, encoding: "utf8", env: sandboxGitEnv(), stdio: "pipe" });
  return out.split("\n").filter((line) => line !== "");
};

const runCheck = (check: Check): Outcome => {
  const child = spawnSync(process.execPath, [here(check.script), ...check.args], { cwd: HOME_CHECKOUT, encoding: "utf8", timeout: CHILD_TIMEOUT_MS,
    env: { ...process.env, GITHUB_REPOSITORY: homeProjectDeclaration().repo, SWEEP_RETRY_TRANSIENT: "1" } });
  const said = firstLine(child.stderr) || firstLine(child.stdout);
  return { name: check.name, code: child.status, line: `${check.name}: exit ${child.status ?? "none (timed out or not started)"}${said === "" ? "" : ` -- ${said}`}` };
};

/**
 * Whether the flag is on. Anything but the boolean `true` is off. The flag is read with the same reader as `routing.haikuDefault`.
 * @param switches the decision switches, by key
 */
export function outsideTrunkOn(switches: Readonly<Record<string, boolean | undefined>>): boolean {
  return switches[OUTSIDE_TRUNK_SWITCH] === true;
}

/**
 * One run of the home. Never throws for a check that fails: each outcome is returned and said, and a commit is marked answered only when every one of its checks gave a verdict.
 * Off does nothing at all: no state read, no git, no child.
 * A run beside the project's own job closes nothing the job closed, since `closurePlan` reports a closed row as already; a commit is asked once, as `checked` names it.
 * The commits owed from earlier runs are asked whether or not the window still reaches them: `at` moves on every run, so a commit left out of `checked` would never be asked again.
 * A commit stays owed until a verdict answers it, and one that cannot be asked goes to the back, so it does not hold the slots of the commits behind it.
 * @param deps the run's dependencies: the switches, the state, the commits and the checks
 * @returns what ran, or why nothing did
 */
export function outsideTrunk(deps: OutsideTrunkDeps): OutsideTrunkResult {
  if (!outsideTrunkOn(deps.switches)) return { ran: false, why: "off" };
  const state = deps.readState();
  if (paced(state, deps)) return { ran: false, why: "paced" };
  const window = windowMinutes(state?.at ?? null, deps.now);
  const commits = deps.commits(window);
  if (commits === null) return commitsUnreadable(window, deps);
  return sweepCommits({ state, commits, window, deps });
}

const commitsUnreadable = (window: number, deps: OutsideTrunkDeps): OutsideTrunkResult => {
  deps.say(`outside-trunk: the commits of the last ${window}m could not be read, so nothing ran and nothing was marked answered`);
  return { ran: false, why: "commits-unreadable" };
};

const sweepCommits = ({ state, commits, window, deps }: { state: OutsideTrunkState | null; commits: string[]; window: number; deps: OutsideTrunkDeps }): OutsideTrunkResult => {
  const checked = answeredBefore(state, commits);
  const owed = unansweredOf(state, commits, checked);
  const asked = owed.slice(0, MAX_SHAS_PER_RUN);
  const outcomes: Outcome[] = [];
  const runAndNote = runNoterOf(deps, outcomes);
  runAndNote({ name: "close-rows-sweep", script: "close-rows-sweep.ts", args: [`--window=${window}`] });
  for (const sha of asked) if (commitAnswered(sha, runAndNote)) checked[sha] = true;
  runAndNote({ name: "board:liveness", script: "board/board-schedule-liveness.ts", args: ["--post"] });
  deps.writeState({ at: deps.now, checked, owed: [...owed.slice(asked.length), ...asked.filter((sha) => checked[sha] !== true)] });
  return { ran: true, outcomes, skipped: owed.length - asked.length };
};

function runNoterOf(deps: OutsideTrunkDeps, outcomes: Outcome[]): (check: Check) => Outcome {
  return (check) => {
    const outcome = deps.run(check);
    deps.say(`outside-trunk: ${outcome.line}`);
    outcomes.push(outcome);
    return outcome;
  };
}

const answeredBefore = (state: OutsideTrunkState | null, commits: string[]): Record<string, true> => {
  const checked: Record<string, true> = {};
  for (const sha of commits) if (state?.checked[sha] === true) checked[sha] = true;
  return checked;
};

const unansweredOf = (state: OutsideTrunkState | null, commits: string[], checked: Record<string, true>): string[] => {
  const everyone = [...new Set([...(state?.owed ?? []), ...commits])];
  return everyone.filter((sha) => checked[sha] !== true);
};

const commitAnswered = (sha: string, runAndNote: (check: Check) => Outcome): boolean => {
  const answered = commitChecks(sha).map((check) => runAndNote(check));
  return answered.every((o) => o.code === 0 || o.code === 1);
};

/**
 * Whether this run falls inside the pacing interval of the previous one and is held back, unless `force` says otherwise. A first run (no state) is never paced.
 * @param state the state the last run wrote, `null` for a first run
 * @param deps the run's dependencies, for `force` and `now`
 */
function paced(state: OutsideTrunkState | null, deps: OutsideTrunkDeps): boolean {
  if (deps.force === true || state === null) return false;
  const since = deps.now - state.at;
  return since >= 0 && since < INTERVAL_MS;
}

/**
 * How far back the sweep and the commit list look: since the last run, with ten minutes over, bounded both ways. No last run is the default.
 * @param lastAt when the last run happened, in milliseconds, or `null` for none
 * @param now the current time, in milliseconds
 */
export function windowMinutes(lastAt: number | null, now: number): number {
  if (lastAt === null || lastAt > now) return DEFAULT_WINDOW_MINUTES;
  return Math.min(MAX_WINDOW_MINUTES, Math.max(MIN_WINDOW_MINUTES, Math.ceil((now - lastAt) / 60_000) + 10));
}

function main(): void {
  refuseUnknownFlags(["--force"], { entry: import.meta.url, command: "atomaut outside-trunk [--force]" });
  const deps = liveDeps({ force: process.argv.includes("--force"), say: (line) => console.log(line) });
  const result = outsideTrunk(deps);
  if (!result.ran) console.log(`outside-trunk: nothing ran (${result.why}${result.why === "off" ? `: ${OUTSIDE_TRUNK_SWITCH} is not true in ${decisionSwitchesPath(HOME_SETTINGS)}` : ""})`);
  process.exit(exitCodeOf(result));
}

/**
 * The process exit for a run: 0 when every check passed, 1 when one gave a refusing verdict or could not close, 2 when one could not ask. A run that did not happen is 0.
 * @param result what the run did
 */
export function exitCodeOf(result: OutsideTrunkResult): number {
  if (!result.ran) return 0;
  const codes = result.outcomes.map((o) => o.code);
  if (codes.some((code) => code === null || code === CANNOT_ASK)) return CANNOT_ASK;
  return codes.some((code) => code !== 0) ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
