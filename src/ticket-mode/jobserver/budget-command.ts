#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: budget -- how many parallel jobs and how much memory this caller may use now (HEY-143), and the leases a heavy command takes from the board's jobserver
/**
 * `atomaut budget [--json]`, `budget acquire`, `budget release <lease>`, `budget share` and `budget run --name=<what> -- <command>`: the client of the jobserver's socket, for runs and for a person's shell.
 *
 * `run` PUTS A RUN'S COMMAND IN A SCOPE OF ITS OWN where `systemd-run` works, inside the slice the caller is in, so the board counts what it takes and learns it under the command's name. THE COMMAND IS HELD TO ITS
 * LEASE AND SOME HEADROOM (`command-cap.ts`, HEY-294), which narrows HEY-143's removal of every cap: only a command that was granted a figure is held, and to that figure plus headroom. In a run it also gets no session
 * bus (`session-bus.ts`), so a browser it starts stays in the scope. A
 * `run` inside a `run` is REFUSED at once (HEY-223): each level is a live process waiting on its child, so a child that re-launches itself under `run` grew a chain without bound (537 levels, 1,078 processes, the host
 * unreachable). The child is told it is inside a run by `ATOMAUT_BUDGET_RUN=<pid>:<name>`.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../../lib/session-bus.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import { RUN_UNIT_ENV } from "../run-scope/scope.ts";
import { JOBS_ENV, MEMORY_ENV, ownArguments, type BudgetRequest, requestOf, RUN_ENV, SHARE_ENV } from "./budget-args.ts";
import { type CommandDeps, liveDeps } from "./budget-host.ts";
import { BYTES_PER_GB, gigabytes } from "./budget.ts";
import { isUnderRun, type ShareTold, shareVerb } from "./budget-share-verb.ts";
import { LOCAL_LEASE, NOT_ANSWERING, onConnection, type Share, shareOf } from "./budget-share.ts";
import type { BudgetAnswer } from "./client.ts";
import { capArguments, capOf, stoppedWords } from "./command-cap.ts";
import type { Ask } from "./desk.ts";
import { holderWords, smallWords } from "./elastic.ts";
import { waitingLine } from "./waiting.ts";

const USAGE = [
  "usage: atomaut budget [--json]",
  "       atomaut budget acquire --name=<what> [--jobs=<n> [--min-jobs=<n>]] [--memory=<size>] [--wait]",
  "       atomaut budget release <lease>",
  "       atomaut budget run --name=<what> [--jobs=<n> [--min-jobs=<n>]] [--memory=<size>] [--single | --elastic] -- <command>",
  "       atomaut budget share --running=<n> [--jobs=<n>]",
].join("\n");

export { JOBS_ENV, MEMORY_ENV, RUN_ENV, SHARE_ENV };

const FLAGS = ["--json", "--wait", "--single", "--elastic", "--name=", "--jobs=", "--min-jobs=", "--memory=", "--running="];

const REFUSED_EXIT = 1;
const USAGE_EXIT = 2;
/** How a command ends that SIGKILL ended, as the kernel ends one past its memory cap. */
const KILLED_EXIT = 137;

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
type Answered = BudgetAnswer & Readonly<{ note?: string }>;

/** The budget of the caller of `deps` as the board gives it, else this machine's estimate, noted as that. */
async function currentBudget(deps: CommandDeps): Promise<Answered> {
  const asked = await attemptAsync(() => onConnection(deps, (client) => client.budget(deps.pid)));
  return asked.ok ? asked.value : { ...(await deps.local()), note: NOT_ANSWERING };
}

/** A budget's `jobs`, `memoryBytes` and `state` on one line, then its `reason`, a line for each `small` lease and each ask that is `waiting`, then its `note` when it has one. PURE. */
function budgetWords({ jobs, memoryBytes, state, reason, note, small = [], waiting = [] }: Answered): string {
  const figures = `jobs=${jobs} memory=${gigabytes(memoryBytes).replace(" ", "")} state=${state ?? "unread"}`;
  const held = small.map((lease) => `${lease.name} (${holderWords(lease)}) ${smallWords(lease)}`);
  return [figures, reason, ...held, ...waiting.map(waitingLine), ...(note === undefined ? [] : [note])].join("\n");
}

/** `budget acquire`, over `deps`: a lease that outlives this process, its id on stdout, for what `request` names. */
async function acquire(deps: CommandDeps, request: BudgetRequest): Promise<number> {
  const { name, wait } = request;
  if (name === undefined || name === "") return usage(deps, "acquire needs --name=<what>");
  if (request.elastic) return usage(deps, "acquire takes no --elastic: no process of it stays to ask again");
  const share = await shareOf(deps, { ...askOf(deps, request, name), wait, detached: true });
  if ("refused" in share) return refused(deps, share.refused);
  deps.err(shareWords(share, askOf(deps, request, name)));
  deps.out(share.lease);
  share.close();
  return 0;
}

/** The request for `name` of the process `pid`, with the `jobs`, `minJobs` and `memoryBytes` named, as one process's `single` total when that is asked (HEY-249), or `elastic` (HEY-291). PURE. */
function askOf({ pid }: CommandDeps, { jobs, minJobs, memoryBytes, single, elastic }: BudgetRequest, name: string): Ask {
  return { pid, name, ...(single ? { single } : {}), ...(elastic ? { elastic } : {}), ...(jobs === undefined ? {} : { jobs }), ...(minJobs === undefined ? {} : { minJobs }), ...(memoryBytes === undefined ? {} : { memoryBytes }) };
}

/** The `jobs` and `memoryBytes` granted for what `ask` names, and when fewer jobs than it declared are granted, how many it asked and either, on a `coreCut`, the cores that were free (HEY-306) or what each job takes, so the command knows the number it may use (HEY-246). PURE. */
function shareWords({ jobs, memoryBytes, coreCut }: Share, ask: Ask): string {
  const granted = `budget: ${jobs} jobs, ${gigabytes(memoryBytes)} for ${ask.name}`;
  if (ask.elastic === true) return `${granted} (elastic: ask again with atomaut budget share --running=<n>)`;
  if (ask.jobs === undefined || jobs >= ask.jobs) return granted;
  if (coreCut === true) return `${granted} (${ask.jobs} asked; ${jobs} core${jobs === 1 ? "" : "s"} free: start at most $${JOBS_ENV})`;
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

/** `budget share`, over `deps`, for what `request` names: the jobs an elastic command may have under way now. */
async function share(deps: CommandDeps, request: BudgetRequest): Promise<number> {
  const { running } = request;
  if (running === undefined) return usage(deps, "share needs --running=<n>");
  if (!isUnderRun(deps.env)) return refused(deps, "share is asked by a command inside budget run, and this is none");
  return shareVerb(deps, { ...request, running });
}

/** `budget run`, over `deps`: take a share for what `request` names, run its command with it, and give the share back when it ends. */
async function run(deps: CommandDeps, request: BudgetRequest): Promise<number> {
  const { name, command } = request;
  if (name === undefined || name === "" || command.length === 0) return usage(deps, "run needs --name=<what> and a command after --");
  if (request.elastic && request.single) return usage(deps, "--elastic and --single do not go together: a single process has no items to ask between");
  const outer = outerRun(deps.env);
  if (outer !== null) return nested(deps, outer);
  const unit = runUnitOf(deps);
  return runShared(deps, { ask: askOf(deps, request, name), command, inRun: unit !== null, scope: await scopeFor(deps, unit) });
}

/** How the `budget run` that `env` is inside is named (` <name> (pid <N>)`), or null when it is inside none. A parent of an earlier release set only `JOBS_ENV`. PURE. */
function outerRun(env: NodeJS.ProcessEnv): string | null {
  const marker = env[RUN_ENV];
  if (marker !== undefined) {
    const colon = marker.indexOf(":");
    return colon === -1 ? ` (${RUN_ENV}=${marker})` : ` ${marker.slice(colon + 1)} (pid ${marker.slice(0, colon)})`;
  }
  return env[JOBS_ENV] === undefined ? null : ` (${JOBS_ENV} is set)`;
}

/**
 * The unit of the run `deps` is in, or null for none. A pane `openCappedPane` opened names it in `env`, and an empty name means no run. A reviewer's pane names none, so its `cgroup` is asked.
 */
function runUnitOf({ env, cgroup }: CommandDeps): string | null {
  const named = env[RUN_UNIT_ENV];
  if (named !== undefined) return named || null;
  return RUN_SCOPE.exec(cgroup()?.split("/").at(-1) ?? "")?.[1] ?? null;
}

/**
 * The scope a command of `deps` in the run `unit` gets, or null for none: outside a run, where the board would not see it and herdr's restart would stop a person's command, and where `systemd-run` makes no scope. A
 * `systemd-run` that refuses a cap on a scope (systemd before 253 takes no `OOMPolicy` there) still makes the scope, uncapped.
 */
async function scopeFor(deps: CommandDeps, unit: string | null): Promise<Scope | null> {
  if (unit === null) return null;
  const name = scopeName(deps, unit);
  if (await deps.canScope(capArguments(capOf(0)))) return { name, isCapped: true };
  return (await deps.canScope([])) ? { name, isCapped: false } : null;
}

/** The name of the scope a command of the run `unit` gets: the unit, then the time `now` and this process's `pid`. */
const scopeName = ({ now, pid }: CommandDeps, unit: string): string => `${unit}-cmd-${now()}${pid}.scope`;

/** A command's scope: its unit name, and whether it can be held to a memory cap. */
type Scope = Readonly<{ name: string; isCapped: boolean }>;

/** A command to run under a share: what to ask for, the command, whether it is a run's, and the scope it gets, if any. */
type Shared = Readonly<{ ask: Ask; command: readonly string[]; inRun: boolean; scope: Scope | null }>;

/** Take the share for what `shared` asks over `deps`, run its command with it, and give it back. */
async function runShared(deps: CommandDeps, shared: Shared): Promise<number> {
  const { ask, scope } = shared;
  const share = await shareOf(deps, { ...ask, ...(scope === null ? {} : { scope: scope.name }), wait: true });
  if ("refused" in share) return refused(deps, share.refused);
  deps.err(shareWords(share, ask));
  sayUncapped(deps, shared);
  return underShare(deps, share, shared);
}

/** Say on the stderr of `deps` why the command of `ask` is held to no memory, when it is `inRun` and its `scope` cannot hold it. */
function sayUncapped(deps: CommandDeps, { ask, inRun, scope }: Shared): void {
  if (inRun && scope === null) deps.err(`budget: ${ask.name} gets no scope here, so it runs without a memory cap`);
  if (scope?.isCapped === false) deps.err(`budget: ${ask.name} gets no memory cap here: systemd-run refuses one`);
}

/** Run the `command` over `deps`, in its `scope`, with what `share` holds and the marker of the run `ask` names, and close the share however it ends; `shared` is what was asked. */
async function underShare(deps: CommandDeps, share: Share, shared: Shared): Promise<number> {
  try {
    return await runHeld(deps, share, shared);
  } finally {
    share.close();
  }
}

/** Run the `command` over `deps` with the environment of `share`, in its `scope` when it has one, held to the share's memory, and say why memory stopped it when it did; `shared` is what was asked. */
async function runHeld(deps: CommandDeps, share: Share, shared: Shared): Promise<number> {
  const { ask, command, scope } = shared;
  const env = envUnder(deps, share, shared);
  if (scope === null) return deps.run(command, env);
  const code = await deps.run(scoped(scope.name, scope.isCapped ? capArguments(capOf(share.memoryBytes)) : [], command), env);
  if (code !== KILLED_EXIT || !scope.isCapped) return code;
  const why = await stoppedWords(deps, { name: ask.name, scope: scope.name, leasedBytes: ask.elastic === true ? null : share.memoryBytes });
  if (why !== null) deps.err(why);
  return code;
}

/** What a command runs with over `deps`: the `jobs` and `memoryBytes` of its share, the marker of the run `ask` names, no session bus when it is `inRun` and, for an elastic one, what `budget share` asks with, its `scope` and `perJobBytes` among it. */
function envUnder(deps: CommandDeps, { jobs, memoryBytes, perJobBytes }: Share, { ask, inRun, scope }: Shared): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(Object.entries(deps.env).filter(([key]) => key !== SHARE_ENV));
  const env = { ...inherited, [JOBS_ENV]: String(jobs), [MEMORY_ENV]: String(memoryBytes), [RUN_ENV]: `${deps.pid}:${ask.name}`, ...(inRun ? { [SESSION_BUS_ENV]: NO_SESSION_BUS } : {}) };
  if (ask.elastic !== true) return env;
  const most = ask.jobs === undefined ? {} : { most: ask.jobs };
  const told: ShareTold = { pid: deps.pid, name: ask.name, at: deps.now(), startedJobs: jobs, perJobBytes: perJobBytes ?? memoryBytes / jobs, ...(scope === null ? {} : { scope: scope.name }), ...most };
  return { ...env, [SHARE_ENV]: JSON.stringify(told) };
}

/** `command` as `systemd-run` starts it in `scope`, beside the caller's own scope, held as `cap` says and ended with herdr, as its pane's processes are. PURE. */
const scoped = (scope: string, cap: readonly string[], command: readonly string[]): string[] =>
  ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${scope}`, "-p", `PartOf=${HERDR_UNIT.systemd}`, ...cap, "--", ...command];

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

const VERBS: Readonly<Record<string, Verb>> = { acquire, release, run, share };

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await runFromShell(process.argv.slice(2));
