// @ts-check
/**
 * What the read-back after a drained reboot reads, one line per thing, by the mode of the host (HEY-344): a tickets-mode host has no tick, standing seats or trace pages, and has a board.
 */
import { absentSeats, type readAgents } from "../../agents/herdr-agents.ts";
import { describe } from "../../host/hang-settings.ts";
import { rebootUnits, type RebootHost } from "./reboot-drain.ts";

/** The values the read-back posts. Read, never judged: `hung_task_panic=0` is intended, not a gap. */
const SYSCTLS = Object.freeze(["softlockup_panic", "panic_on_rcu_stall", "panic_on_oops", "hung_task_panic", "panic"]);
/** The board, on a host that serves tickets only. */
const BOARD_SERVICE = "atomaut-instance.service";

export type ReadBackDeps = { run: (argv: string[]) => string, host: () => RebootHost, uname: () => string, agents: () => ReturnType<typeof readAgents>, seats: () => string[], proc: (name: string) => string, tracePages: () => Promise<string> };

/**
 * One line per thing read by hand, each `NOT READ` rather than missing when its read was refused.
 * @param deps the readings to take
 */
export async function readBack(deps: ReadBackDeps): Promise<string[]> {
  const kernel = [attempt("uname -r", () => deps.uname().trim()), ...SYSCTLS.map((name) => attempt(`kernel.${name}`, () => deps.proc(name).trim()))];
  return [...kernel, ...(await hostLines(deps))];
}

function attempt(label: string, read: () => string): string {
  try { return `- ${label}: ${read()}`; } catch (cause) { return `- ${label}: NOT READ (${describe(cause)})`; }
}

async function hostLines(deps: ReadBackDeps): Promise<string[]> {
  const found = hostOf(deps);
  if (typeof found === "string") return [found];
  if (found.mode === "tickets") return [attempt("board", () => activeState(deps.run, BOARD_SERVICE))];
  return orgLines(deps, rebootUnits(found.prefix));
}

/**
 * The host, or the line that says it could not be read.
 * @param deps the readings to take
 */
function hostOf(deps: ReadBackDeps): RebootHost | string {
  try { return deps.host(); } catch (cause) { return `- what the host runs: NOT READ (${describe(cause)})`; }
}

/**
 * `systemctl is-active` exits non-zero for a unit that is not active, and what it printed is still the answer.
 * @param run runs systemctl
 * @param unit the unit asked about
 */
function activeState(run: (argv: string[]) => string, unit: string): string {
  try { return run(["systemctl", "--user", "is-active", unit]).trim(); } catch (cause) { return printedBy(cause); }
}

/** What the failed command printed, or `cause` thrown again when it printed nothing. */
function printedBy(cause: unknown): string {
  const said = String((cause as { stdout?: unknown }).stdout ?? "").trim();
  if (said === "") throw cause;
  return said;
}

/**
 * The lines only an org of standing sessions has: the tick, the seats and the trace pages.
 * @param deps the readings to take
 * @param units the host's unit names
 */
async function orgLines(deps: ReadBackDeps, units: ReturnType<typeof rebootUnits>): Promise<string[]> {
  const trace = await deps.tracePages().then((s) => `- trace pages: ${s}`, (cause) => `- trace pages: NOT READ (${describe(cause)})`);
  return [attempt("work tick", () => tickState(deps, units)), attempt("standing seats", () => seatState(deps)), trace];
}

function tickState({ run }: ReadBackDeps, units: ReturnType<typeof rebootUnits>): string {
  const fired = Number(run(["systemctl", "--user", "show", units.tickService, "-p", "ExecMainStartTimestampMonotonic", "--value"]).trim()) > 0;
  return `${fired ? "fired since boot" : "has NOT fired since boot"}; timer ${activeState(run, units.tickTimer)}`;
}

function seatState(deps: ReadBackDeps): string {
  const listing = deps.agents();
  if (listing === null) throw new Error("herdr's workspace listing could not be read");
  const absent = absentSeats(deps.seats(), listing);
  return absent.length === 0 ? "every persistent seat is listed" : `ABSENT: ${absent.join(", ")}`;
}
