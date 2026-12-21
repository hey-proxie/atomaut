#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: budget -- how many parallel jobs and how much memory this caller may use now (HEY-143), and the leases a heavy command takes from the board's jobserver
/**
 * `atomaut budget [--json]`, `budget acquire`, `budget release <lease>` and `budget run --name=<what> -- <command>`: the client of the jobserver's socket, for runs and for a person's shell.
 *
 * `run` PUTS A RUN'S COMMAND IN A SCOPE OF ITS OWN where `systemd-run` works, inside the slice the caller is in, so the board counts what it takes and learns it under the command's name. No memory property is set. A
 * `run` inside a `run` is REFUSED at once (HEY-223): each level is a live process waiting on its child, so a child that re-launches itself under `run` grew a chain without bound (537 levels, 1,078 processes, the host
 * unreachable). The child is told it is inside a run by `ATOMAUT_BUDGET_RUN=<pid>:<name>`.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { HERDR_UNIT } from "../../install/herdr-place.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { ownArguments, type BudgetRequest, requestOf } from "./budget-args.ts";
import { type CommandDeps, liveDeps } from "./budget-host.ts";
import { type Budget, BYTES_PER_GB, gigabytes } from "./budget.ts";
import { LOCAL_LEASE, NOT_ANSWERING, onConnection, type Share, shareOf } from "./budget-share.ts";
import type { Ask } from "./desk.ts";

/** What a command run under a share is told of it. */
export const JOBS_ENV = "ATOMAUT_BUDGET_JOBS";
export const MEMORY_ENV = "ATOMAUT_BUDGET_MEMORY";
/** The marker a command run under `budget run` carries: the pid of that `budget run`, a `:`, and its `--name`. */
export const RUN_ENV = "ATOMAUT_BUDGET_RUN";

const USAGE = [
  "usage: atomaut budget [--json]",
  "       atomaut budget acquire --name=<what> [--jobs=<n>] [--memory=<size>] [--wait]",
  "       atomaut budget release <lease>",
  "       atomaut budget run --name=<what> [--jobs=<n>] [--memory=<size>] [--single] -- <command>",
].join("\n");

const FLAGS = ["--json", "--wait", "--single", "--name=", "--jobs=", "--memory="];

const REFUSED_EXIT = 1;
const USAGE_EXIT = 2;

type Verb = (deps: CommandDeps, request: BudgetRequest) => Promise<number>;

/** `argv` as the shell gave it: a flag of `budget`'s own that it does not read is refused, and the command after `--` keeps its flags. */
async function runFromShell(argv: readonly string[]): Promise<void> {
  refuseUnknownFlags(FLAGS, { entry: import.meta.url, command: "atomaut budget", argv: [...ownArguments(argv)] });
  process.exitCode = await main(argv);
}

/** The command on `argv` over `deps`; answers its exit code. */
export async function main(argv: readonly string[], deps: CommandDeps = liveDeps()): Promise<number> {
  const request = requestOf(argv);
  if (typeof request === "string") return usage(deps, request);
  const [verb] = request.words;
  if (verb === undefined) return show(deps, request);
  const act = VERBS[verb];
  return act === undefined ? usage(deps, `${verb} is not a verb of budget`) : act(deps, request);
}

/** `atomaut budget`, over `deps`: the budget as the board gives it, or this machine's estimate, as `json` when that is asked. Its jobs are no more than a gigabyte of its memory each (HEY-246). */
async function show(deps: CommandDeps, { json }: BudgetRequest): Promise<number> {
  const asked = await currentBudget(deps);
  const budget = { ...asked, jobs: asked.jobs === 0 ? 0 : Math.max(1, Math.min(asked.jobs, Math.floor(asked.memoryBytes / BYTES_PER_GB))) };
  deps.out(json ? JSON.stringify(budget) : budgetWords(budget));
  return 0;
}

/** A budget, with the `note` that says the board did not give it. */
type Answered = Budget & Readonly<{ note?: string }>;

/** The budget of the caller of `deps` as the board gives it, else this machine's estimate, noted as that. */
async function currentBudget(deps: CommandDeps): Promise<Answered> {
  const asked = await attemptAsync(() => onConnection(deps, (client) => client.budget(deps.pid)));
  return asked.ok ? asked.value : { ...(await deps.local()), note: NOT_ANSWERING };
}

/** A budget's `jobs`, `memoryBytes` and `state` on one line, then its `reason`, then its `note` when it has one. PURE. */
function budgetWords({ jobs, memoryBytes, state, reason, note }: Answered): string {
  const figures = `jobs=${jobs} memory=${gigabytes(memoryBytes).replace(" ", "")} state=${state ?? "unread"}`;
  return [figures, reason, ...(note === undefined ? [] : [note])].join("\n");
}

/** `budget acquire`, over `deps`: a lease that outlives this process, its id on stdout, for what `request` names. */
async function acquire(deps: CommandDeps, request: BudgetRequest): Promise<number> {
  const { name, wait } = request;
  if (name === undefined || name === "") return usage(deps, "acquire needs --name=<what>");
  const share = await shareOf(deps, { ...askOf(deps, request, name), wait, detached: true });
  if ("refused" in share) return refused(deps, share.refused);
  deps.err(shareWords(share, askOf(deps, request, name)));
  deps.out(share.lease);
  share.close();
  return 0;
}

/** The request for `name` of the process `pid`, with the `jobs` and `memoryBytes` named, as one process's `single` total when that is asked (HEY-249). PURE. */
function askOf({ pid }: CommandDeps, { jobs, memoryBytes, single }: BudgetRequest, name: string): Ask {
  return { pid, name, ...(single ? { single } : {}), ...(jobs === undefined ? {} : { jobs }), ...(memoryBytes === undefined ? {} : { memoryBytes }) };
}

/** The `jobs` and `memoryBytes` granted for what `ask` names, and when fewer jobs than it declared are granted, how many it asked and what each takes, so the command knows the number it may use (HEY-246). PURE. */
function shareWords({ jobs, memoryBytes }: Share, ask: Ask): string {
  const granted = `budget: ${jobs} jobs, ${gigabytes(memoryBytes)} for ${ask.name}`;
  if (ask.jobs === undefined || jobs >= ask.jobs) return granted;
  return `${granted} (${ask.jobs} asked; memory fits ${jobs} at ${gigabytes(memoryBytes / jobs)} each: start at most $` + JOBS_ENV + ')';
}

/** `budget release <lease>`, over `deps`, with the lease among `words`. A board that does not answer holds no lease any more. */
async function release(deps: CommandDeps, { words }: BudgetRequest): Promise<number> {
  const [, lease, ...more] = words;
  if (lease === undefined || more.length > 0) return usage(deps, "release needs one lease");
  if (lease === LOCAL_LEASE) return 0;
  const asked = await attemptAsync(() => onConnection(deps, (client) => client.release(lease)));
  if (asked.ok) return asked.value.ok ? 0 : refused(deps, asked.value.reason ?? `no lease ${lease}`);
  deps.err("budget: board not answering, so it holds no lease to release");
  return 0;
}

/** `budget run`, over `deps`: take a share for what `request` names, run its command with it, and give the share back when it ends. */
async function run(deps: CommandDeps, request: BudgetRequest): Promise<number> {
  const { name, command } = request;
  if (name === undefined || name === "" || command.length === 0) return usage(deps, "run needs --name=<what> and a command after --");
  const outer = outerRun(deps.env);
  if (outer !== null) return nested(deps, outer);
  return runShared(deps, { ask: askOf(deps, request, name), command, scope: await scopeFor(deps) });
}

/** How the `budget run` that `env` is inside is named (` <name> (pid <N>)`), or null when it is inside none. A parent of an earlier release set only `JOBS_ENV`. PURE. */
function outerRun(env: NodeJS.ProcessEnv): string | null {
  const marker = env[RUN_ENV];
  if (marker !== undefined) {
    const colon = marker.indexOf(":");
    return colon < 0 ? ` (${RUN_ENV}=${marker})` : ` ${marker.slice(colon + 1)} (pid ${marker.slice(0, colon)})`;
  }
  return env[JOBS_ENV] === undefined ? null : ` (${JOBS_ENV} is set)`;
}

/**
 * The scope a command of `deps` gets, or null for none: outside a run, where the board would not see it and herdr's restart would stop a person's command, and where `systemd-run` makes no scope.
 */
async function scopeFor(deps: CommandDeps): Promise<string | null> {
  const unit = deps.env[RUN_UNIT_ENV];
  if (!unit) return null;
  return (await deps.canScope()) ? scopeName(deps, unit) : null;
}

/** The name of the scope a command of the run `unit` gets: the unit, then the time `now` and this process's `pid`. */
const scopeName = ({ now, pid }: CommandDeps, unit: string): string => `${unit}-cmd-${now()}${pid}.scope`;

/** A command to run under a share: what to ask for, the command, and the scope it gets, if any. */
type Shared = Readonly<{ ask: Ask; command: readonly string[]; scope: string | null }>;

/** Take the share for what `shared` asks over `deps`, run its command with it, and give it back. */
async function runShared(deps: CommandDeps, shared: Shared): Promise<number> {
  const { ask, scope } = shared;
  const share = await shareOf(deps, { ...ask, ...(scope === null ? {} : { scope }), wait: true });
  if ("refused" in share) return refused(deps, share.refused);
  deps.err(shareWords(share, ask));
  return underShare(deps, share, shared);
}

/** Run the `command` over `deps`, in its `scope`, with what `share` holds and the marker of the run `ask` names, and close the share however it ends. */
async function underShare(deps: CommandDeps, share: Share, { ask, command, scope }: Shared): Promise<number> {
  try {
    const env = { ...deps.env, [JOBS_ENV]: String(share.jobs), [MEMORY_ENV]: String(share.memoryBytes), [RUN_ENV]: `${deps.pid}:${ask.name}` };
    return await deps.run(scope === null ? command : scoped(scope, command), env);
  } finally {
    share.close();
  }
}

/** `command` as `systemd-run` starts it in `scope`, beside the caller's own scope and ended with herdr, as its pane's processes are. PURE. */
const scoped = (scope: string, command: readonly string[]): string[] =>
  ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${scope}`, "-p", `PartOf=${HERDR_UNIT.systemd}`, "--", ...command];

/** Say `why` the arguments are wrong on the stderr of `deps`, with the usage. */
function usage(deps: CommandDeps, why: string): number {
  deps.err(`budget: ${why}\n${USAGE}`);
  return USAGE_EXIT;
}

/** Say `why` nothing was done on the stderr of `deps`. */
function refused(deps: CommandDeps, why: string): number {
  deps.err(`budget: ${why}`);
  return REFUSED_EXIT;
}

/** Say on the stderr of `deps` that the `run` is inside the run `outer` names, and may not start. */
function nested(deps: CommandDeps, outer: string): number {
  deps.err(`budget run: already inside budget run${outer}; the child must not re-launch itself`);
  return REFUSED_EXIT;
}

const VERBS: Readonly<Record<string, Verb>> = { acquire, release, run };

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await runFromShell(process.argv.slice(2));
