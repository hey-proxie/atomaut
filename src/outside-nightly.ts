#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: outside-nightly -- run the project's nightly org jobs from this repository's own workflow, when the project's `outside.nightly` is on
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decisionSwitchesPath, readSwitches } from "./decision-provider.ts";
import { flagValue, refuseUnknownFlags } from "./lib/cli-flags.ts";
import { gh as runGh } from "./merge-guard/lookups.ts";
import { commentsSince } from "./ticket-port/comments-since.ts";
import { commentOnIssue } from "./ticket-port/issue-comment.ts";
import { printDiagnostic, processState } from "./triage-provider.ts";

export const OUTSIDE_NIGHTLY_FLAG = "outside.nightly";
/** A comment this young on the report issue, carrying the same finding, is the first actor's: the clocks are hourly, so an hour's worth is the whole of "already said". */
export const RECENT_MINUTES = 50;

/**
 * One org job: the command it runs, and whether its output is a report to post when it is non-zero.
 * A report job's exit code is the posting's, since a finding is the report's business and not a failed job.
 */
export type Job = { argv: readonly string[]; report: boolean };
/**
 * The jobs, named as the project's workflow names them so the canary's comparison reads one name on both sides.
 * Beside the project's own job the pair is idempotent, because the second actor finds the work done: `trunk-sweep` acts only on a tip with zero check runs, `close-rows-sweep` only on open rows, and `ready:audit` writes nothing.
 * The workflow's clock runs after the project's, so the project's job is the first actor, and the `close-rows-sweep` window of 120 is sized to survive a temporary loss of the trigger.
 */
export const JOBS: Readonly<Record<string, Job>> = Object.freeze({
  "ready-audit": { argv: ["ready:audit"], report: false },
  gateSweep: { argv: ["trunk-sweep"], report: false },
  closeRowsSweep: { argv: ["close-rows-sweep", "--window=120"], report: false },
  watch: { argv: ["org-watch"], report: true },
});

export type Deps = {
  /** Runs one `agent-org` command with `env` over the process's own, returning its exit code and everything it printed. */
  run: (argv: readonly string[], env: Record<string, string>) => { code: number; output: string };
  /** `gh <args>`, returning stdout; throws on a non-zero exit. */
  gh: (args: string[]) => string;
  now: () => number;
  print: (line: string) => void;
};

const BIN = join(dirname(fileURLToPath(import.meta.url)), "bin.ts");
const liveDeps: Deps = {
  run: (argv, env) => {
    const done = spawnSync(process.execPath, [BIN, ...argv], { env: { ...process.env, ...env }, encoding: "utf8" });
    return { code: done.status ?? 1, output: `${done.stdout ?? ""}${done.stderr ?? ""}` };
  },
  gh: runGh,
  now: () => Date.now(),
  print: (line) => console.log(line),
};

/** With `--read-flag` it prints `on=` for `GITHUB_OUTPUT`: the workflow mints its token only when that reads `true`. */
function main() {
  refuseUnknownFlags(["--repo", "--only", "--report-issue", "--read-flag"], { entry: import.meta.url, command: "atomaut outside-nightly" });
  const on = outsideNightlyOn(process.cwd());
  if (process.argv.includes("--read-flag")) {
    console.log(`on=${on}`);
    return;
  }
  const repo = flagValue(process.argv, "repo");
  const only = flagValue(process.argv, "only");
  const reportIssue = Number(flagValue(process.argv, "report-issue"));
  const names = (only ?? "").split(",").filter((name) => name !== "");
  const unknown = names.filter((name) => !Object.hasOwn(JOBS, name));
  const isMalformedRequest = repo === undefined || !/^[^/\s]+\/[^/\s]+$/.test(repo) || names.length === 0 || unknown.length > 0 || !Number.isInteger(reportIssue) || reportIssue <= 0;
  if (isMalformedRequest) {
    console.error(`outside-nightly: needs --repo=<owner/name> --only=<${Object.keys(JOBS).join(",")}> --report-issue=<n>${unknown.length > 0 ? `; not jobs: ${unknown.join(", ")}` : ""}`);
    process.exitCode = 2;
    return;
  }
  if (!on) {
    console.log(`OUTSIDE-NIGHTLY: off -- ${OUTSIDE_NIGHTLY_FLAG} is not true in ${decisionSwitchesPath(process.cwd())}; nothing was run.`);
    return;
  }
  process.exitCode = runJobs(names, { repo, reportIssue }, liveDeps);
}

/**
 * Runs the named jobs in order. Every selected job runs even when an earlier one failed, because the four ask different questions.
 * Each job is run with `GITHUB_REPOSITORY` set to `repo`, since the tool reads the repository it serves from there.
 * @param names the names of the jobs to run, in order
 * @param target the repository the jobs act on and the issue a report goes to
 * @param target.repo the repository, as `owner/name`
 * @param target.reportIssue the number of the issue a report is posted to
 * @param target.jobs the jobs by name, `JOBS` by default
 * @param deps the ways out of the process: running a command, `gh`, the clock and printing
 * @returns the exit code: 0, or the first non-zero a selected job returned
 */
export function runJobs(names: readonly string[], { repo, reportIssue, jobs = JOBS }: { repo: string; reportIssue: number; jobs?: Readonly<Record<string, Job>> }, deps: Deps): number {
  let exit = 0;
  for (const name of names) {
    const job = jobs[name];
    deps.print(`OUTSIDE-NIGHTLY: ${name}: agent-org ${job.argv.join(" ")} against ${repo}`);
    const { code, output } = deps.run(job.argv, { GITHUB_REPOSITORY: repo });
    if (output !== "") deps.print(output.trimEnd());
    const result = job.report ? (code === 0 ? 0 : postReport(output, repo, reportIssue, deps)) : code;
    if (result !== 0) deps.print(`OUTSIDE-NIGHTLY: ${name}: exited ${result}`);
    if (exit === 0) exit = result;
  }
  return exit;
}

/**
 * Posts a non-zero `org-watch` report on the issue, unless the issue already carries its finding from the last few minutes. The watch job is the one place the two actors could say a thing twice, so the finding is checked first.
 * A read that fails posts anyway, and says so: a duplicate comment is a smaller fault than a red main nobody was told of.
 * @param report the text `org-watch` printed
 * @param repo the repository, as `owner/name`
 * @param issue the number of the issue the report is posted to
 * @param deps the ways out of the process, as {@link Deps}
 * @returns 0 when posted or already said, 1 when the post failed
 */
function postReport(report: string, repo: string, issue: number, deps: Deps): number {
  const recent = recentComments(repo, issue, deps);
  if (recent !== null && alreadyReported(report, recent)) {
    deps.print(`OUTSIDE-NIGHTLY: watch: #${issue} already carries this finding from the last ${RECENT_MINUTES} minutes -- not posting it again.`);
    return 0;
  }
  if (recent === null) deps.print(`OUTSIDE-NIGHTLY: watch: could not read #${issue}'s recent comments, so whether this is already said is unknown -- posting it.`);
  try {
    commentOnIssue({ repo, issue, body: report, run: deps.gh });
    deps.print(`OUTSIDE-NIGHTLY: watch: posted the finding on #${issue}.`);
    return 0;
  } catch (cause) {
    deps.print(`OUTSIDE-NIGHTLY: watch: could not post on #${issue} -- ${cause instanceof Error ? cause.message : cause}`);
    return 1;
  }
}

/**
 * The comment bodies on `issue` written in the last {@link RECENT_MINUTES} minutes, or `null` when they could not be read: not-known is not none. The read is the repository's comments since then
 * (one paginated call, `commentsSince`), and the issue is picked out of them by the comment's own `issue_url`. A malformed record makes the whole read not-known rather than a crash that posts nothing.
 * @param repo the repository, as `owner/name`
 * @param issue the number of the issue whose comments are wanted
 * @param deps the ways out of the process: `gh` and the clock
 * @param deps.gh runs `gh` with the arguments and returns its stdout
 * @param deps.now the current time in milliseconds
 */
function recentComments(repo: string, issue: number, { gh, now }: Pick<Deps, "gh" | "now">): string[] | null {
  const read = (args: string[]): unknown[] | null => {
    try {
      const pages: unknown = JSON.parse(gh(args));
      return Array.isArray(pages) ? pages : null;
    } catch {
      return null;
    }
  };
  const comments = commentsSince({ repo, since: now() - RECENT_MINUTES * 60_000, run: read });
  const isMalformedComments = comments === null || !comments.every((comment) => typeof comment === "object" && comment !== null && typeof comment.issue_url === "string" && typeof comment.body === "string");
  if (isMalformedComments) return null;
  return comments.filter((comment) => comment.issue_url.endsWith(`/issues/${issue}`)).map((comment) => comment.body);
}

/** @returns whether any of `recentBodies` states the finding `report` does */
export function alreadyReported(report: string, recentBodies: readonly string[]): boolean {
  const key = findingKey(report);
  return recentBodies.some((body) => findingKey(body) === key);
}

/**
 * The finding a report states, without the hours it is read at: "for 3h" and "for 4h" are the same red main, which an hour's difference between the two actors must not make two comments.
 * @param report the text of a report, or of a comment that may state its finding
 */
export function findingKey(report: string): string {
  return report.replace(/\bfor (at least )?\d+h\b/g, "for Nh").trim();
}

/**
 * @param projectDir the project's checkout, whose decisions file is read
 * @param options the seams: where a diagnostic goes, the process state, and the file reader
 * @param options.diagnostic prints a line about an unusable file
 * @param options.state the process state the switches are read with
 * @param options.read reads the decisions file
 * @returns whether the project at `projectDir` has switched the outside home on; an unusable file is off, and says so once through `diagnostic`.
 */
export function outsideNightlyOn(projectDir: string, { diagnostic = printDiagnostic, state = processState, read = readFileSync }: { diagnostic?: (line: string) => void; state?: typeof processState; read?: typeof readFileSync } = {}): boolean {
  const switches = readSwitches(decisionSwitchesPath(projectDir), { diagnostic, state, read }) as Record<string, boolean | undefined>;
  return switches[OUTSIDE_NIGHTLY_FLAG] === true;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
