/** What `--reboot` says and exits with, on one line. */
import { inspect } from "node:util";

import { describe } from "../host/hang-settings.ts";
import type { RebootDependencies, RebootLine, RebootResult, TraceWriter } from "../host-kernel.types.ts";
import { notPutBack, putBackWords, untilBoot } from "../install/update/reboot-drain.ts";
import { followStreak, rebootExitCode } from "./deferral-streak.ts";
import type { Streak, StreakSeams } from "./deferral-streak.types.ts";
import { drainedReboot, REBOOT_ARGV } from "./drained-reboot.ts";

/**
 * The drained reboot with what `--reboot` says and exits with. A throw is said too: the board quotes the last journal entry, and a stack's tail says nothing.
 * @param dependencies the seams the reboot runs through
 * @param deferrals where the run of deferrals is kept
 * @param trace takes a throw's stack and causes, before the line, so the line stays the last entry
 */
export async function rebootAndReport(dependencies: RebootDependencies, deferrals: StreakSeams, trace: TraceWriter = (text) => process.stderr.write(text)): Promise<RebootLine> {
  try {
    return await reportOfTry(dependencies, deferrals);
  } catch (error) {
    trace(`${inspect(error)}\n`);
    return { line: oneLine(`kernel: reboot FAILED: ${describe(error)}`), exitCode: 1 };
  }
}

/**
 * One try at the reboot, counted in the run of deferrals, as its line and exit status.
 * @param dependencies the seams the reboot runs through
 * @param deferrals where the run of deferrals is kept
 */
async function reportOfTry(dependencies: RebootDependencies, deferrals: StreakSeams): Promise<RebootLine> {
  const result = await drainedReboot(dependencies);
  const streak = followStreak(result.outcome, deferrals);
  return { line: rebootReport(result, streak), exitCode: rebootExitCode(result.outcome, streak) };
}

/** Each line of `text` is a journal entry of its own, and the board quotes only the last: an error's line breaks must not split a report. */
const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/**
 * @param result the outcome of the reboot
 * @param streak what the run of deferrals says of it
 * @returns what the caller says aloud, on one line, including a deferral
 */
export function rebootReport(result: RebootResult, streak: Streak = {}): string {
  const fault = streak.fault === undefined || streak.unrecorded ? "" : ` !! ${streak.fault}.`;
  return oneLine(`${outcomeWords(result, streak)}${fault}`);
}

function outcomeWords(result: RebootResult, streak: Streak): string {
  switch (result.outcome) {
    case "not-needed": { return `kernel: ${result.reading?.running} is the newest installed; no reboot.`; }
    case "not-read": { return `kernel: NOT READ -- ${result.reading?.why ?? result.error}; no reboot.`; }
    case "refused-loop": { return `kernel: reboot REFUSED. ${result.finding?.detail}`; }
    case "starts-not-held": { return `kernel: no reboot; the board's starts could not be held (${result.error}), so nothing was drained.${notPutBack(result)}`; }
    case "deferred": { return deferredReport(result, streak); }
    case "reboot-failed": { return `kernel: \`${REBOOT_ARGV.join(" ")}\` failed (${result.error}); the record is put back${putBackWords(result)}.${notPutBack(result)}`; }
    default: { return `kernel: rebooting from ${result.reading?.running} to ${result.reading?.installed}${untilBoot(result.host)}.`; }
  }
}

/**
 * A deferral that makes the service fail leads with why, because the board quotes only the start of the line.
 * @param result the deferred try
 * @param streak what the run of deferrals says of it
 * @param streak.overdueSince when an overdue run began
 * @param streak.unrecorded whether this deferral could not be counted
 * @param streak.fault why not
 */
function deferredReport(result: RebootResult, { overdueSince, unrecorded, fault }: Streak): string {
  const held = result.held?.join("; ");
  const rest = `${putBackWords(result)}.${notPutBack(result)}`;
  if (unrecorded) return `kernel: reboot DEFERRED and NOT RECORDED: ${fault}. Held by: ${held}${rest}`;
  if (overdueSince === undefined) return `kernel: reboot DEFERRED${putBackWords(result)}. Held by: ${held}.${notPutBack(result)}`;
  return `kernel: reboot to ${result.reading?.installed} DEFERRED since ${new Date(overdueSince).toISOString().slice(0, 10)}, held by: ${held}${rest}`;
}
