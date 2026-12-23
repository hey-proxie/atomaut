/**
 * How the tick reads the gate's answer: its exit codes, the line about GitHub's status page, the whole orders a killed gate printed, and what the tick does next.
 */

/**
 * `0` the tick completed (quiet or delivered); `1` orders had nowhere to go; `2` a read was refused; `70` it CRASHED.
 *
 * `CRASH` is a code of its own because `node` exits `1` on any uncaught exception, and `1` is ATTENTION here. The unit does not declare `CRASH` a success.
 */
export const EXIT = { QUIET: 0, ATTENTION: 1, CANNOT_ASK: 2, CRASH: 70 };

/** work-gate's own contract, named here so the mapping below reads as a mapping and not as magic numbers. */
export const GATE = { QUIET: 0, WORK: 1, CANNOT_ASK: 2, PARTIAL: 3, PACED: 4 };

/** What the tick kept of the gate's run: its status and output, and whether it was killed at its budget (with the whole orders it printed). */
export type GateOutcome = { overBudget: boolean; handed: string[] | undefined; gateStatus: number | null; gateStdout: string; };

/** The gate's line about GitHub's status page (`holdForIncidentNow`): all three states say the call's wall, `N ms`, and a read that never got one says `wall not read`. */
const GITHUB_STATUS_WALL = /^(?:github-status: operational \(call |github-status: UNKNOWN \(.*; |GITHUB INCIDENT: .* \(call )(\d+) ms\)/m;

/**
 * The wall of the gate's GitHub-status call, read from the stderr the tick relays (a11ign/a11ign#3730), so it is a phase of the line and nobody greps the
 * journal for it. `undefined` when the line is absent or has no number: the tick must not fail, nor claim a zero, for a line it could not read.
 * @param gateStderr @returns {number | undefined}
 */
export function githubStatusWallMs(gateStderr: string | null | undefined): number | undefined {
  const wall = GITHUB_STATUS_WALL.exec(gateStderr ?? "")?.[1];
  return wall === undefined ? undefined : Number(wall);
}

/**
 * The whole order lines of a gate that was killed at its budget (#1080). The gate prints one JSON line per order, so the segment after the last newline
 * is the one the kill cut (empty when the output ended on a newline); it is dropped, and so is any line that is not JSON.
 * @param printed what the gate printed to stdout before it was killed
 */
export function wholeOrderLines(printed: string): string[] {
  return printed.split("\n").slice(0, -1).filter((line) => {
    try {
      JSON.parse(line);
      return true;
    } catch {
      return false;
    }
  });
}

export function nextAfterGate(gate: GateOutcome, queued: number): { deliver: boolean; exit?: number; why?: string; } {
  if (gate.handed !== undefined && gate.handed.length === 0) return { deliver: false, exit: EXIT.CANNOT_ASK };
  return afterGate(gate.overBudget ? GATE.PARTIAL : gate.gateStatus ?? EXIT.CANNOT_ASK, { queued });
}

/**
 * What the tick should do next, given how the gate exited. The CRASH check comes first, because a crash used to land in the WORK branch: node exits `1` on a throw, and the preload moves that to `70`.
 *
 * `PARTIAL` (3) PROCEEDS, and that is the interesting one. `PACED` (4) is its twin for a gate whose only unread lanes were skipped by design, and proceeds too. The gate reports PARTIAL when one lane answered
 * and the other did not: the orders it printed are real and worth delivering, and the unread lane is
 * reported rather than waited for. Holding real work back because a different queue was unreachable would
 * be the quiet-org reading in the other direction.
 *
 * A QUIET GATE IS NOT AN IDLE TICK WHEN SOMEBODY HAS QUEUED AN ORDER (#1966). `prompt-session.ts` leaves
 * an order it could not deliver in a queue `wake.ts` delivers from -- and the case that queue exists for
 * is a reviewer who is busy REVIEWING, which is very often a tick with nothing else outstanding. Exiting
 * here on the gate's code alone would have held that order back exactly when it was the only work there
 * was, and the author would have been told it was queued by something that then never ran.
 *
 * @param code the number
 * @param [waiting] how many authored orders are waiting in the handoff queue
 * @param waiting.queued the number
 * @returns
 */
export function afterGate(code: number, { queued = 0 }: { queued?: number; } = {}): { deliver: boolean; exit?: number; why?: string; } {
  if (code === EXIT.CRASH) return crashedGate(code);
  if (code === GATE.QUIET) return quietGate(queued);
  if (code === GATE.WORK) return { deliver: true };
  if (code === GATE.PARTIAL) return { deliver: true, why: "one lane could not be read; see the gate's stderr" };
  if (code === GATE.PACED) return { deliver: true, why: "lane(s) skipped by pacing, none refused; see the gate's stderr" };
  return { deliver: false, exit: EXIT.CANNOT_ASK,
    why: `work-gate exited ${code} -- nothing was examined, so NOTHING was woken. This is not a quiet org.` };
}

function crashedGate(code: number): { deliver: boolean; exit?: number; why?: string; } {
  return { deliver: false, exit: EXIT.CRASH,
    why: `work-gate CRASHED (exit ${code}; its stack is above) -- nothing was examined, so NOTHING was woken. This is not a quiet org and not a busy one.` };
}

function quietGate(queued: number): { deliver: boolean; exit?: number; why?: string; } {
  if (queued === 0) return { deliver: false, exit: EXIT.QUIET };
  return { deliver: true,
    why: `the gate is quiet, but ${queued} authored order(s) are queued for delivery` };
}
