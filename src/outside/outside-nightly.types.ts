import type { readFileSync } from "node:fs";

import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { processState } from "../routes/triage-provider.ts";

/**
 * One org job: the command it runs, and whether its output is a report to post when it is non-zero.
 * A report job's exit code is the posting's, since a finding is the report's business and not a failed job.
 */
export type Job = { argv: readonly string[]; report: boolean };

/** The ways out of the process: running an `agent-org` command, `gh`, the clock and printing. */
export type Dependencies = {
  /** Runs one `agent-org` command with `env` over the process's own, returning its exit code and everything it printed. */
  run: (argv: readonly string[], environment: Record<string, string>) => { code: number; output: string };
  /** `gh <args>`, returning stdout; throws on a non-zero exit. */
  gh: (arguments_: string[]) => string;
  now: () => number;
  print: (line: string) => void;
};

/** A finding to post: the report text, the repository and the issue it goes on, and the ways out of the process. */
export type FindingPost = { report: string; repo: string; issue: number; deps: Dependencies };

/** The project's switches that the outside home reads, as the request handler takes them. */
export type NightlySwitches = { outsideNightlyOn: boolean };

/** A parsed request: the repository, the job names in order, and the issue a report goes to. */
export type JobRequest = { repo: string; names: string[]; reportIssue: number };

/** Where the jobs act: the repository, the issue a report is posted to, and the jobs by name (`JOBS` by default). */
export type RunJobsTarget = { repo: string; reportIssue: number; jobs?: Readonly<Record<string, Job>> };

/** One job to run, where it runs and how it reports: the job's name and definition, the repository, the issue and the ways out. */
export type JobStep = { name: string; job: Job; repo: string; reportIssue: number; deps: Dependencies };

/** The seams that answer whether the outside home is switched on: where a diagnostic goes, the process state and the file reader. */
export type NightlyOnSeams = {
  diagnostic?: (line: string) => void;
  state?: typeof processState;
  read?: typeof readFileSync;
};

/** How the test's report issue is read: refused, answered with records that are not comments, or through the caller's own `gh`. */
export type Reads = { couldNotAsk: true } | { malformed: unknown[] } | { ghPrints: () => string };

/** A comment written on the report issue (or on `issue` when given), at the time `at` in epoch ms. */
export type IssueComment = { at: number; body: string; issue?: number };

/** The choices for the test's report issue: whether the post is refused, and how the comments are read. */
export type IssueWorldOptions = { postFails?: boolean; reads?: Reads };

/** A row the close sweep's test world holds, with the number, body and labels it needs. */
export type MergedRowSpec = { number: number; body: string; labels: string[] };

/** The part of the fake code host's rows the comment reads replace. */
export type CommentRowReads = Partial<NonNullable<ReturnType<typeof createFakeCodeHost>["rows"]>>;

/** Restores the console's log function that the test silenced. */
export type RestoreConsole = () => void;

/** The shape of the workflow file the test reads, with the parts it checks. */
export type NightlyWorkflow = {
  on: { schedule: { cron: string }[] };
  permissions: Record<string, string>;
  env: Record<string, string>;
  jobs: Record<string, { permissions: Record<string, string>; steps: { id?: string; if?: string; uses?: string; run?: string; with?: Record<string, string>; env?: Record<string, string> }[] }>;
};
