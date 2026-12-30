// @ts-check
/**
 * How the command is started: its environment and, where `systemd-run` works, a scope of its own.
 *
 * `run` PUTS A RUN'S COMMAND IN A SCOPE OF ITS OWN where `systemd-run` works, inside the slice the caller is in, so the board counts what it takes and learns it under the command's name. THE COMMAND IS HELD TO ITS
 * LEASE AND SOME HEADROOM (`command-cap.ts`, HEY-294), which narrows HEY-143's removal of every cap: only a command that was granted a figure is held, and to that figure plus headroom. In a run it also gets no session
 * bus (`session-bus.ts`), so a browser it starts stays in the scope.
 *
 * A FIXED COMMAND'S SCOPE STARTS WITH A CPU QUOTA OF ONE CORE A JOB (HEY-477), so a program that sizes itself from the machine sees its share; the board sets it again at each look (`cpu-limits/`). An elastic
 * command starts without one, so that a pool sized at its start can still grow. THE SCOPE OF A CHECK ALSO GETS A LOW CPU WEIGHT (HEY-501, `yielding.ts`), so it yields a busy core to a reading or a measurement.
 */
import { HERDR_UNIT } from "../../../install/herdr/herdr-place.ts";
import { attemptAsync } from "../../../lib/attempt.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../../../lib/processes/session-bus.ts";
import { CORES_ENV, JOBS_ENV, MEMORY_ENV, RUN_ENV, RUN_NAMESPACE_ENV, SHARE_ENV } from "../budget-arguments.ts";
import type { Scope, Shared } from "../budget-command.types.ts";
import type { Ask, CommandDependencies, Share, ShareTold } from "../index.types.ts";
import { capArguments, capOf,UNSCOPED_OOM_SCORE } from "../leased-command/command-cap.ts";
import type { StopRest } from "../leased-command/interrupted-command.types.ts";
import { isYielding,YIELDING_PROPERTIES } from "../leased-command/yielding.ts";

/** What Python 3.13 and later answers `os.cpu_count()` with, since it reads no quota. */
const PYTHON_CPUS_ENV = "PYTHON_CPU_COUNT";

/** Start over `dependencies` the command of `shared`, in its `scope` when it has one, with what `share` holds; one of a run with no scope is the first the kernel stops for memory. Answers how it ended. */
export function runCommand(dependencies: CommandDependencies, share: Share, shared: Shared): Promise<number> {
  const { ask, command, inRun, scope } = shared;
  const environment = environmentUnder(dependencies, share, shared);
  if (scope === null) return dependencies.run(command, environment, inRun ? { oomScore: UNSCOPED_OOM_SCORE } : {});
  const cap = scope.isCapped ? capArguments(share.isLimitBooked === true ? share.memoryBytes : capOf(share.memoryBytes)) : [];
  const argv = scoped(scope, [...cap, ...quotaArguments(ask, share.workers ?? share.jobs), ...weightArguments(shared)], command);
  return dependencies.run(argv, environment, { stopRest: stopOf(dependencies, scope) });
}

/** What kills, over `dependencies`, what an interrupt left in `scope`: one that is gone, or a manager that refuses, leaves nothing more to do. */
const stopOf = (dependencies: CommandDependencies, scope: Scope): StopRest => () => attemptAsync(() => dependencies.systemctl(["kill", "--signal=SIGKILL", scope.name]));

/** What a command runs with over `dependencies`: the `workers` of a wide share, else the `jobs` and `memoryBytes` of its share (with `bookedBytes`, `perJobBytes` and `allowedPerJobBytes` when it has them), the marker of the run `ask` names, no session bus when it is `inRun` and, for an elastic one, what `budget share` asks with, its `scope` and `perJobBytes` among it. */
function environmentUnder(dependencies: CommandDependencies, { jobs, workers = jobs, memoryBytes, bookedBytes = memoryBytes, perJobBytes, allowedPerJobBytes }: Share, { ask, inRun, scope }: Shared): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(Object.entries(dependencies.env).filter(([key]) => key !== SHARE_ENV && key !== RUN_NAMESPACE_ENV));
  const environment = { ...inherited, [JOBS_ENV]: String(workers), ...coresOf(ask, jobs), [MEMORY_ENV]: String(memoryBytes), [RUN_ENV]: `${dependencies.pid}:${ask.name}`, ...(inRun && { [SESSION_BUS_ENV]: NO_SESSION_BUS }), ...(dependencies.pidNamespace !== undefined && { [RUN_NAMESPACE_ENV]: dependencies.pidNamespace }) };
  if (ask.elastic !== true) return scope === null ? environment : { ...environment, [PYTHON_CPUS_ENV]: inherited[PYTHON_CPUS_ENV] ?? String(workers) };
  const most = { ...(ask.jobs !== undefined && { most: ask.jobs }), ...(ask.minJobs !== undefined && { least: ask.minJobs }) };
  const told: ShareTold = { pid: dependencies.pid, name: ask.name, at: dependencies.now(), startedJobs: jobs, perJobBytes: perJobBytes ?? bookedBytes / jobs, ...(allowedPerJobBytes !== undefined && { allowedPerJobBytes }), ...(scope !== null && { scope: scope.name }), ...(ask.command !== undefined && { command: ask.command }), ...(ask.ownJobs === true && { ownJobs: true }), ...most };
  return { ...environment, [SHARE_ENV]: JSON.stringify(told) };
}

/** The cores a wide run is told beside its workers: the `jobs` of the lease of its `ask`. PURE. */
const coresOf = (ask: Ask, jobs: number): NodeJS.ProcessEnv => (ask.wide === true ? { [CORES_ENV]: String(jobs) } : {});

/** The `systemd-run` properties that start the scope of what `ask` names held to `jobs` cores of CPU time, which for a wide one is a core a worker, so that its runner sees them all; none for an elastic one. PURE. */
const quotaArguments = (ask: Ask, jobs: number): string[] => (ask.elastic === true ? [] : ["-p", `CPUQuota=${jobs * 100}%`]);

/** The `systemd-run` properties that have the scope of the `command` yield a busy core when it is a check (HEY-501): none for one the caller `askedElastic`, which is how readings run, or one that is neither read as a check nor started wide, as the `ask` says. PURE. */
const weightArguments = ({ askedElastic, ask, command }: Shared): readonly string[] => (askedElastic !== true && isCheck(ask, command) ? YIELDING_PROPERTIES : []);

/** Whether what `ask` names is a check: started wide, or a `command` read as one. PURE. */
const isCheck = (ask: Ask, command: readonly string[]): boolean => ask.wide === true || isYielding(command);

/** `command` as `systemd-run` starts it in the scope of `name`, beside the caller's own scope, with its words kept by `verbatim`, held as `held` says and ended with herdr, as its pane's processes are. PURE. */
const scoped = ({ name, verbatim }: Scope, held: readonly string[], command: readonly string[]): string[] =>
  ["systemd-run", "--user", "--scope", "--quiet", "--slice-inherit", `--unit=${name}`, ...verbatim, "-p", `PartOf=${HERDR_UNIT.systemd}`, ...held, "--", ...command];
