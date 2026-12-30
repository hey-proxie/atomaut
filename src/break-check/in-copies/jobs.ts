/** What runs the jobs of a trial in its copies: the runner, the gate that gives way, the watch of the shared cores, and what starts further copies. */
import { join } from "node:path";

import { hasSlotHolderBelow } from "../../suite-slots/suite-slot-record.ts";
import { slotDirectory } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { MEMORY_ENV, RUN_ENV } from "../../ticket-mode/jobserver/budget-arguments.ts";
import { jobserverSocket } from "../../ticket-mode/jobserver/socket.ts";
import { connectJobserver } from "../../ticket-mode/jobserver/socket/client.ts";
import { ticketStateDirectoryOf } from "../../ticket-mode/jobserver/ticket-state-directory.ts";
import { sliceCgroupOf } from "../../ticket-mode/run-scope/commands-limit.ts";
import { CopyUse, readCopyUnder } from "../copies/copy-use.ts";
import type { ReadCopy } from "../copies/copy-use.types.ts";
import { CopyWatch } from "../copies/copy-watch.ts";
import type { Leave } from "../copies/copy-watch.types.ts";
import { FurtherCopies } from "../copies/further-copies.ts";
import { gateOf } from "../host-share/give-way.ts";
import type { Gate } from "../host-share/give-way.types.ts";
import { leaseOf, whoWaits } from "../host-share/give-way-board.ts";
import { heldBy } from "../host-share/held-cores.ts";
import type { Held } from "../host-share/held-cores.types.ts";
import { heldJobs } from "../host-share/share.ts";
import type { Copied, Copying, CopyTrial, Jobs, LookNow } from "../in-copies.types.ts";
import type { Run } from "../index.types.ts";
import { isolationOf } from "../one-run/isolation.ts";
import { runnerOf } from "../one-run/runner.ts";
import type { Team } from "../trials.types.ts";

const LOOK_EVERY_MS = 5000;
const CGROUPS = "/sys/fs/cgroup";

/** What reads the copies, or null where they cannot be looked at: without scopes, which `scopeName` names, or without break-check's own cgroup, beside which theirs are, that `dependencies` says. */
export function readerOf({ dependencies, scopeName }: CopyTrial): ReadCopy | null {
  if (scopeName === null) return null;
  const own = dependencies.cgroup?.();
  if (!own) return null;
  const slice = sliceCgroupOf(own);
  return dependencies.shares?.read ?? readCopyUnder(join(CGROUPS, slice));
}

/**
 * What runs the jobs of `trial` in the `copies` under `directory`, until `signal` ends them, and, where the copies can be looked at, what starts further ones, as `looked` says. Its runs are held back while the check
 * gives way, which stops the `clock` and says how far it is by `done`.
 */
export async function jobsIn(trial: CopyTrial, { directory, copies, looked, signal, clock, done }: Copying): Promise<Jobs> {
  const { dependencies, plan } = trial;
  const held = heldBy({ ...dependencies.shares, environment: dependencies.environment, copies: plan.jobs, say: dependencies.complain });
  const watch = looked === undefined ? undefined : watchOf(trial, held, looked.read);
  const isolations = await Promise.all(copies.map((_, job) => isolationIn(trial, directory, job)));
  const gate = gateIn(trial, held, { signal, clock, done });
  const run = gate.around(runnerIn(trial, { directory, copies, isolations, held, watch, signal }));
  if (looked === undefined || watch === undefined) return { run, gate };
  const further = new FurtherCopies({ plan, directory, tree: looked.tree, copies, isolations, isolationOf: (job) => isolationIn(trial, directory, job), say: dependencies.complain, isWanted: () => !signal.aborted && watch.isWanted(), onRefused: () => watch.refuse() });
  const helpers = { join: (team: Team) => watch.join(team), isWanted: () => watch.isWanted(), prepare: (job: number) => further.prepare(job) };
  return { run, gate, watch, helpers, settle: () => held.settle() };
}

const isolationIn = ({ plan, isSandboxed }: CopyTrial, directory: string, job: number): Promise<string[]> => isolationOf({ ...plan, directory, job, isSandboxed });

/**
 * What holds back the runs of a trial while another run waits for the slot of its `plan` or for its lease, which `dependencies` say and whose cores are `held`. `signal` ends the trials, the `clock` stands while it
 * gives way, and `done` says how far they are.
 */
function gateIn({ dependencies, plan }: CopyTrial, held: Held, { signal, clock, done }: Pick<Copying, "signal" | "clock" | "done">): Gate {
  const { environment, complain } = dependencies;
  const pid = Number(environment[RUN_ENV]?.split(":", 1)[0]);
  const connect = pid > 0 ? async () => connectJobserver(jobserverSocket(ticketStateDirectoryOf(environment))) : null;
  const waiting = whoWaits({ slotFolder: plan.slot.isHeld ? slotDirectory() : null, connect });
  const lease = connect === null ? null : leaseOf(pid, connect, () => hasSlotHolderBelow(slotDirectory(), pid));
  return gateOf({ waiting, slot: plan.slot, lease, shrink: () => held.shrink(), clock, stop: signal, say: complain, done });
}

/** What watches the copies of `trial` as they share the cores `held`, by what `read` says of them; `dependencies` says how often. */
function watchOf({ dependencies }: CopyTrial, held: Held, read: ReadCopy): CopyWatch {
  const { environment, complain, shares = {} } = dependencies;
  const { lookEveryMs = LOOK_EVERY_MS, now = Date.now, every = onTimer } = shares;
  const booked = Number(environment[MEMORY_ENV] ?? 0) / heldJobs(environment);
  return new CopyWatch({ use: new CopyUse({ read, now, everyMs: lookEveryMs }), held, say: complain, bookedBytesPerCore: booked, everyMs: lookEveryMs, every });
}

function onTimer(ms: number, look: LookNow): Leave {
  const timer = setInterval(look, ms);
  return () => clearInterval(timer);
}

/** The runner of a trial in the `copies` under `directory`, whose runs `signal` ends: of its `plan`, by its `selection`, in scopes `scopeName` names, started with `scopeOptions`, each with a part of the cores `held`, through its `isolations`, told to `watch`, over `dependencies`. */
function runnerIn({ dependencies, plan, selection, scopeName, scopeOptions }: CopyTrial, { directory, copies, isolations, held, watch, signal }: Copied): Run {
  return runnerOf({ directory, copies, selection, isolations, folder: plan.folder, takePart: held.take, watch, memoryBytes: plan.options.memoryBytes, scopeName, scopeOptions, control: dependencies.control, signal });
}
