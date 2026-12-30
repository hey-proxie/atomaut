/**
 * The drained reboot. `run` is the one way a process is started, and the privileged command is a constant that `runPrivileged` compares by value before it spawns. The sudoers grant is
 * `/usr/bin/systemctl reboot` and nothing else, and this file must not ask for more.
 */
import { describe } from "../host/hang-settings.ts";
import type { CommandRunner, HostFactsRead, LastRecordRead, PendingReboot, RebootDependencies, RebootResult } from "../host-kernel.types.ts";
import { failureOf, holdStarts, notPutBack, putBack, waitUntilDrained } from "../install/update/reboot-drain.ts";
import { kernelReading } from "./kernel-release-reading.ts";
import { stillOlderFinding } from "./still-older-finding.ts";

/** THE ONE PRIVILEGED COMMAND the host grants. A new element here is a new sudoers line, which is `ceo`'s and the chairman's to give. */
export const REBOOT_ARGV = Object.freeze(["sudo", "systemctl", "reboot"]);

/**
 * THE DRAINED REBOOT, in the order #3846 ran by hand: hold what starts work (the board's starts, on a host that serves tickets), wait until nothing is mid-turn, `sudo systemctl reboot`.
 * The hold is released on every road that does not end in a reboot. It is never forced: a seat or a run still busy at {@link DRAIN_BOUND_MS} defers.
 * The record is written BEFORE the reboot (the process does not outlive it) and put back if the command fails.
 * @param dependencies the seams the reboot runs through
 */
export async function drainedReboot(dependencies: RebootDependencies): Promise<RebootResult> {
  const reading = kernelReading(dependencies.uname, dependencies.bootEntries);
  if (reading.state === "not-read") return { outcome: "not-read", reading };
  if (reading.state === "current") return { outcome: "not-needed", reading };
  const last = lastReboot(dependencies);
  if ("unread" in last) return { outcome: "not-read", reading, error: `the record of the last reboot: ${last.unread}` };
  const finding = stillOlderFinding(last.record, reading, dependencies.now());
  if (finding !== null) return { outcome: "refused-loop", reading, finding };
  const facts = hostFacts(dependencies);
  if ("unread" in facts) return { outcome: "not-read", reading, error: `the host's unit prefix and mode: ${facts.unread}` };
  return stopAndDrain(dependencies, { host: facts.host, reading, previous: last.record });
}

function hostFacts({ host }: RebootDependencies): HostFactsRead {
  try { return { host: host() }; } catch (error) { return { unread: describe(error) }; }
}

/**
 * Hold what starts work, then drain.
 * @param dependencies the seams the reboot runs through
 * @param pending the host, the kernel reading and the record to restore
 */
async function stopAndDrain(dependencies: RebootDependencies, pending: PendingReboot): Promise<RebootResult> {
  const { host, reading } = pending;
  const unheld = holdStarts(dependencies, host);
  if (unheld !== undefined) return { outcome: "starts-not-held", reading, host, error: unheld };
  return drainThenReboot(dependencies, pending);
}

/**
 * Puts back what was stopped or held unless the host is rebooting, a throw included.
 * @param dependencies the seams the reboot runs through
 * @param pending the host, the kernel reading and the record to restore
 */
async function drainThenReboot(dependencies: RebootDependencies, pending: PendingReboot): Promise<RebootResult> {
  const result = await rebootOrWarn(dependencies, pending);
  return result.outcome === "rebooted" ? result : { ...result, ...putBack(dependencies, pending.host) };
}

/**
 * The drained reboot, or the error that says what could not be put back when it throws.
 * @param dependencies the seams the reboot runs through
 * @param pending the host, the kernel reading and the record to restore
 */
async function rebootOrWarn(dependencies: RebootDependencies, pending: PendingReboot): Promise<RebootResult> {
  try {
    return await rebootWhenDrained(dependencies, pending);
  } catch (error) {
    throw withWarnings(error, notPutBack({ host: pending.host, ...putBack(dependencies, pending.host) }));
  }
}

/** `cause` as it is, or, when something could not be put back, an error that says so too, in `warnings`. */
function withWarnings(cause: unknown, warnings: string): unknown {
  return warnings === "" ? cause : new Error(`${describe(cause)}.${warnings}`, { cause });
}

async function rebootWhenDrained(dependencies: RebootDependencies, { host, reading, previous }: PendingReboot): Promise<RebootResult> {
  const held = await waitUntilDrained(dependencies, host);
  if (held.length > 0) return { outcome: "deferred", reading, host, held };
  dependencies.store.write({ at: dependencies.now(), from: String(reading.running), to: String(reading.installed), ...(dependencies.row !== undefined && { row: dependencies.row }) });
  const failed = failureOf(() => runPrivileged([...REBOOT_ARGV], dependencies.run));
  if (failed === undefined) return { outcome: "rebooted", reading, host };
  dependencies.store.write(previous);
  return { outcome: "reboot-failed", reading, host, error: failed };
}

/**
 * THE ONLY WAY A PRIVILEGED PROCESS STARTS.
 * @param argv the command to run, which must be the granted one
 * @param run the runner that starts it
 */
export function runPrivileged(argv: string[], run: CommandRunner) {
  if (argv.length !== REBOOT_ARGV.length || argv.some((word, i) => word !== REBOOT_ARGV[i])) {
    throw new Error(`refusing to run \`${argv.join(" ")}\` with privilege: the only granted command is \`${REBOOT_ARGV.join(" ")}\``);
  }
  return run(argv);
}

/**
 * @param dependencies the seams the reboot runs through
 * @param dependencies.store the record store
 */
function lastReboot({ store }: RebootDependencies): LastRecordRead {
  try { return { record: store.read() }; } catch (error) { return { unread: describe(error) }; }
}
