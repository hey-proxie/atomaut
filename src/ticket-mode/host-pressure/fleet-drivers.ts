// @ts-check
/**
 * Which runs drive the fleet (HEY-246), so the relief never freezes one to relieve memory: a roll-out frozen half way is worth more than the memory it holds, and the run that fills the host is a reading, not a roll-out.
 *
 * A RUN DRIVES THE FLEET when a process in its scopes has an argument that is exactly a `fleet:<word>` script name, or runs the fleet client (`tickets.fleetCommand`, `fleet` by default) as its whole argv prefix, directly or as the
 * script of an interpreter, or when its current `working` outcome declares a fleet job wait that has not ended. ARGUMENTS ARE COMPARED WHOLE: a prompt or a `grep` pattern that only mentions `fleet:patch` does not match.
 *
 * A RUN STAYS PROTECTED FOR {@link PROTECTED_MS} AFTER IT WAS LAST SEEN DRIVING, because a roll-out has gaps between commands. The look is limited to {@link LOOK_MS}; a look that fails or is late keeps the last answer, so a failed
 * read never makes a protected run freezable before its time is up. What is kept is in memory only.
 */
import { basename } from "node:path";
import { attemptAsync } from "../../lib/attempt.ts";
import type { RunProcess } from "./run-processes.ts";
import type { HostSample } from "./sample.ts";

/** How long a run stays protected after it was last seen driving the fleet (10 minutes). */
export const PROTECTED_MS = 10 * 60_000;

/** The longest a look at the processes may take. */
export const LOOK_MS = 1_000;

/** A script of the fleet's own, as a package script is named: `fleet:patch`. */
const FLEET_SCRIPT = /^fleet:[A-Za-z][\w-]*$/;

/** The programs that run a script named by their first argument. */
const INTERPRETERS = new Set(["node", "nodejs", "tsx", "bun", "deno", "python", "python3", "bash", "sh", "zsh"]);

/** What the guard reads: the processes of the scopes named, the argv of the client, and whether a run's current outcome declares a fleet job wait that has not ended. */
export type FleetSeams = Readonly<{
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  fleetCommand: () => readonly string[];
  waitsOnJob: (unit: string) => boolean;
  now: () => number;
}>;

/** What the relief asks of the guard: a look at each sample of the host, and whether a run is protected at a time. */
export type FleetWatch = Readonly<{ look: (sample: HostSample) => Promise<void>; protects: (unit: string, at: number) => boolean }>;

/** The guard over `seams`: it looks at the processes at each sample of the host and keeps when each run was last seen driving the fleet. */
export function fleetWatch(seams: FleetSeams): FleetWatch {
  const lastSeen = new Map<string, number>();
  const look = async (sample: HostSample): Promise<void> => {
    const seen = await within(LOOK_MS, () => driving(seams, sample));
    for (const unit of seen ?? []) lastSeen.set(unit, seams.now());
  };
  const protects = (unit: string, at: number): boolean => {
    const seen = lastSeen.get(unit);
    return (seen !== undefined && at - seen < PROTECTED_MS) || seams.waitsOnJob(unit);
  };
  return { look, protects };
}

/** The units of the runs in `sample` that drive the fleet now, by the processes `seams` reads. Rejects when the processes cannot be read. */
async function driving(seams: FleetSeams, sample: HostSample): Promise<Set<string>> {
  const processes = await seams.processes(sample.scopes.map(({ scope }) => scope));
  const fleetCommand = seams.fleetCommand();
  return new Set(processes.filter(({ argv }) => drivesFleet(argv, fleetCommand)).map(({ unit }) => unit));
}

/** Whether a process with the arguments `argv` drives the fleet, the client being `fleetCommand`. PURE. */
export function drivesFleet(argv: readonly string[], fleetCommand: readonly string[]): boolean {
  if (argv.some((arg) => FLEET_SCRIPT.test(arg))) return true;
  if (fleetCommand.length === 0) return false;
  const script = argv.length > 0 && INTERPRETERS.has(basename(argv[0]!)) ? [argv, argv.slice(1)] : [argv];
  return script.some((candidate) => startsWith(candidate, fleetCommand));
}

/** Whether `argv` begins with the whole of `prefix`, the program of it spelt by its name or by a path to it. PURE. */
function startsWith(argv: readonly string[], prefix: readonly string[]): boolean {
  if (argv.length < prefix.length) return false;
  return prefix.every((word, at) => argv[at] === word || (at === 0 && basename(argv[at]!) === word));
}

/** What `read` gives within `ms`, or null when it fails or is late. A late answer is left unused. */
async function within<T>(ms: number, read: () => Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), ms); });
  const answer = await Promise.race([attemptAsync(read), late]);
  clearTimeout(timer);
  return answer !== null && answer.ok ? answer.value : null;
}
