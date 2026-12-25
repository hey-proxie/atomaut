// @ts-check
/**
 * What the read-back after a drained reboot reads, one line per thing, by the mode of the host (HEY-344): a tickets-mode host has no tick, standing seats or trace pages, and has a board.
 */
import { absentSeats } from "../../agents/herdr-agents.ts";
import { describe } from "../../host/hang-settings.ts";
import { rebootUnits } from "./reboot-drain.ts";
import type { CommandFailure, ReadBackDependencies, Reading, RunCommand } from "./reboot-read-back.types.ts";
import type { RebootHost } from "./reboot-drain.types.ts";

/** The values the read-back posts. Read, never judged: `hung_task_panic=0` is intended, not a gap. */
const SYSCTLS = Object.freeze(["softlockup_panic", "panic_on_rcu_stall", "panic_on_oops", "hung_task_panic", "panic"]);
/** The board, on a host that serves tickets only. */
const BOARD_SERVICE = "atomaut-instance.service";

/**
 * One line per thing read by hand, each `NOT READ` rather than missing when its read was refused.
 * @param dependencies the readings to take
 */
export async function readBack(dependencies: ReadBackDependencies): Promise<string[]> {
  const kernel = [attempt("uname -r", () => dependencies.uname().trim()), ...SYSCTLS.map((name) => attempt(`kernel.${name}`, () => dependencies.proc(name).trim()))];
  return [...kernel, ...(await hostLines(dependencies))];
}

function attempt(label: string, read: Reading): string {
  try { return `- ${label}: ${read()}`; } catch (error) { return `- ${label}: NOT READ (${describe(error)})`; }
}

async function hostLines(dependencies: ReadBackDependencies): Promise<string[]> {
  const found = hostOf(dependencies);
  if (typeof found === "string") return [found];
  if (found.mode === "tickets") return [attempt("board", () => activeState(dependencies.run, BOARD_SERVICE))];
  return orgLines(dependencies, rebootUnits(found.prefix));
}

/**
 * The host, or the line that says it could not be read.
 * @param dependencies the readings to take
 */
function hostOf(dependencies: ReadBackDependencies): RebootHost | string {
  try { return dependencies.host(); } catch (error) { return `- what the host runs: NOT READ (${describe(error)})`; }
}

/**
 * `systemctl is-active` exits non-zero for a unit that is not active, and what it printed is still the answer.
 * @param run runs systemctl
 * @param unit the unit asked about
 */
function activeState(run: RunCommand, unit: string): string {
  try { return run(["systemctl", "--user", "is-active", unit]).trim(); } catch (error) { return printedBy(error); }
}

/** What the failed command printed, or `cause` thrown again when it printed nothing. */
function printedBy(cause: unknown): string {
  const said = String((cause as CommandFailure).stdout ?? "").trim();
  if (said === "") throw cause;
  return said;
}

/**
 * The lines only an org of standing sessions has: the tick, the seats and the trace pages.
 * @param dependencies the readings to take
 * @param units the host's unit names
 */
async function orgLines(dependencies: ReadBackDependencies, units: ReturnType<typeof rebootUnits>): Promise<string[]> {
  const trace = await tracePagesLine(dependencies);
  return [attempt("work tick", () => tickState(dependencies, units)), attempt("standing seats", () => seatState(dependencies)), trace];
}

async function tracePagesLine({ tracePages }: ReadBackDependencies): Promise<string> {
  try { return `- trace pages: ${await tracePages()}`; } catch (error) { return `- trace pages: NOT READ (${describe(error)})`; }
}

function tickState({ run }: ReadBackDependencies, units: ReturnType<typeof rebootUnits>): string {
  const isFired = Number(run(["systemctl", "--user", "show", units.tickService, "-p", "ExecMainStartTimestampMonotonic", "--value"]).trim()) > 0;
  return `${isFired ? "fired since boot" : "has NOT fired since boot"}; timer ${activeState(run, units.tickTimer)}`;
}

function seatState(dependencies: ReadBackDependencies): string {
  const listing = dependencies.agents();
  if (listing === null) throw new Error("herdr's workspace listing could not be read");
  const absent = absentSeats(dependencies.seats(), listing);
  return absent.length === 0 ? "every persistent seat is listed" : `ABSENT: ${absent.join(", ")}`;
}
