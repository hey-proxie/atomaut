// @ts-check
/**
 * What the drained kernel reboot stops, holds and waits for on the host it runs on (HEY-344): the unit names under the host's prefix, the tick timer of an org-mode host, the board's starts on a host that serves
 * tickets, and everything mid-turn. `host-kernel.ts` owns the reboot itself.
 */
import type { readAgents } from "../../agents/herdr-agents.ts";
import { homeHostConfig, readUnitsDeclaration, renderedName, type HostMode } from "../../host/host-config.ts";
import { hostModeOf } from "../../host-units/host-mode.ts";
import { describe } from "../../host/hang-settings.ts";
import type { HoldStore } from "./reboot-hold.ts";

const MINUTE_MS = 60_000;
/** How long a busy seat or a running job may hold the reboot before it is DEFERRED (what was stopped is put back and the deferral said). */
export const DRAIN_BOUND_MS = 30 * MINUTE_MS;
export const DRAIN_POLL_MS = 30_000;
/** How long past the drain bound a hold on the board's starts lasts if nothing removes it. */
const HOLD_SLACK_MS = 5 * MINUTE_MS;
/** The tool's own updater, which is no project unit: it runs under this name whatever the prefix, and a reboot mid-update would cut it. */
const UPDATER_SERVICE = "atomaut-auto-update.service";

/** What the reboot has to know of its host: the prefix its unit names carry, whether it runs an org of standing sessions, and whether it serves tickets. */
export type RebootHost = Readonly<{ prefix: string; mode: HostMode; servesTickets: boolean }>;
export type DrainDeps = { run: (argv: string[]) => string; agents: () => ReturnType<typeof readAgents>; now: () => number; sleep: (ms: number) => Promise<void>;
  ticketHolds: (ignoreSeats: readonly string[]) => string[]; hold: HoldStore; ignoreSeats?: string[]; ignoreUnits?: string[] };
/** Why what the reboot stopped or held is still stopped or held, when it is. */
export type StillStopped = Readonly<{ host?: RebootHost; timerRestartError?: string; holdReleaseError?: string }>;

/** Read when a reboot or a read-back runs, never at import: `host:check` imports these modules and must load on a host with no declaration. */
export function liveRebootHost(): RebootHost {
  const host = homeHostConfig();
  return { prefix: readUnitsDeclaration().prefix, mode: hostModeOf(host).mode, servesTickets: host.servesTickets === true };
}

/**
 * Stops the tick timer of an org-mode host; a host with no tick timer has nothing to stop.
 * @param deps the seams the reboot runs through
 * @param host the host being drained
 * @returns why the timer would not stop, or nothing
 */
export function stopTickTimer(deps: DrainDeps, host: RebootHost): string | undefined {
  return tickTimer(deps, host, "stop");
}

/**
 * Holds the board's starts on a host that serves tickets.
 * @param deps the seams the reboot runs through
 * @param host the host being drained
 * @returns why they are not held, or nothing
 */
export function holdStarts(deps: DrainDeps, host: RebootHost): string | undefined {
  if (!host.servesTickets) return undefined;
  return failureOf(() => deps.hold.write(deps.now(), deps.now() + DRAIN_BOUND_MS + HOLD_SLACK_MS));
}

/**
 * Runs `act`, and says why it failed.
 * @param act what to run
 * @returns why it threw, or nothing
 */
export function failureOf(act: () => unknown): string | undefined {
  try { act(); return undefined; } catch (cause) { return describe(cause); }
}

/**
 * Starts the tick timer again and releases the board's starts, whichever this host had stopped or held.
 * @param deps the seams the reboot runs through
 * @param host the host that is not rebooting
 */
export function putBack(deps: DrainDeps, host: RebootHost): Omit<StillStopped, "host"> {
  const holdReleaseError = host.servesTickets ? failureOf(() => deps.hold.clear()) : undefined;
  return { timerRestartError: startTickTimer(deps, host), holdReleaseError };
}

/**
 * @param deps the seams the reboot runs through
 * @param host the host that is not rebooting
 * @returns why the tick timer is not running again, or nothing
 */
export function startTickTimer(deps: DrainDeps, host: RebootHost): string | undefined {
  return tickTimer(deps, host, "start");
}

function tickTimer({ run }: DrainDeps, host: RebootHost, verb: "start" | "stop"): string | undefined {
  if (host.mode !== "org") return undefined;
  return failureOf(() => run(["systemctl", "--user", verb, rebootUnits(host.prefix).tickTimer]));
}

/**
 * The units the reboot names, as the installer renders them under `prefix`.
 * - `tickTimer` starts a tick: STOPPED, never disabled, since a boot starts it again. Only an org-mode host has one.
 * - `rebootService` runs `--reboot` on a clock. A oneshot shows as `activating` while it runs, which counts as a host job, so unexcused it would hold its own reboot.
 * - `interruptibleService` is the compile cache janitor, which holds no reboot: it removes one file at a time and finishes a half-removed folder on its next run.
 * @param prefix the project's unit-name prefix
 */
export function rebootUnits(prefix: string) {
  const unit = (name: string) => renderedName(`${name}.in`, prefix);
  return { tickTimer: unit("work-tick.timer"), tickService: unit("work-tick.service"), rebootService: unit("kernel-reboot.service"),
    interruptibleService: unit("compile-cache-prune.service"), hostJobs: `${prefix}*.service` };
}

/**
 * Poll until nothing holds, or the bound passes. A host that serves tickets needs TWO clear readings in a row: a pass of the board that began before its starts were held can still start a run after the first.
 * @param deps the seams the reboot runs through
 * @param host the host being drained
 * @returns what still held at the end (empty: drained)
 */
export function waitUntilDrained(deps: DrainDeps, host: RebootHost): Promise<string[]> {
  return poll(deps, host, { deadline: deps.now() + DRAIN_BOUND_MS, clear: 0 });
}

async function poll(deps: DrainDeps, host: RebootHost, { deadline, clear }: { deadline: number; clear: number }): Promise<string[]> {
  const held = whatHolds(deps, host);
  const clearNow = held.length === 0 ? clear + 1 : 0;
  if (clearNow === (host.servesTickets ? 2 : 1)) return [];
  if (deps.now() >= deadline) return held.length > 0 ? held : ["idle for one reading only when the drain bound ended"];
  await deps.sleep(DRAIN_POLL_MS);
  return poll(deps, host, { deadline, clear: clearNow });
}

/**
 * WHAT HOLDS A REBOOT: a host job (a `<prefix>*.service`, or the tool's updater, still `activating`, which is how a oneshot job shows while it runs), on an org-mode host a seat mid-turn (`working`), and on one that serves tickets
 * what {@link DrainDeps.ticketHolds} says. `blocked` and `idle` and `done` are not a turn in progress, and `unknown` is a workspace with no agent in it (wake.ts). A listing that could not be
 * read HOLDS the reboot: unknown is not idle.
 * @param deps the seams the reboot runs through
 * @param host the host being drained
 */
export function whatHolds(deps: DrainDeps, host: RebootHost): string[] {
  const { ignoreSeats = [] } = deps;
  const seats = host.mode === "org" ? seatHolds(deps.agents(), ignoreSeats) : [];
  const tickets = host.servesTickets ? deps.ticketHolds(ignoreSeats) : [];
  return [...seats, ...tickets, ...jobHolds(deps, host.prefix)];
}

function seatHolds(seats: ReturnType<typeof readAgents>, ignoreSeats: readonly string[]): string[] {
  if (seats === null) return ["NOT READ: herdr's workspace listing"];
  return seats.filter((a) => a.status === "working" && !ignoreSeats.includes(a.label)).map((a) => `seat ${a.label} is mid-turn`);
}

function jobHolds(deps: DrainDeps, prefix: string): string[] {
  try { return runningJobs(deps, prefix).map((unit) => `host job ${unit} is running`); } catch (cause) { return [`NOT READ: the host jobs (${describe(cause)})`]; }
}

/**
 * The units starting now. One systemd is about to start again (`auto-restart`, listed as `activating`) is no job: a service that keeps failing would block the reboot for as long as it fails.
 * @param deps the seams the reboot runs through
 * @param deps.run runs systemctl
 * @param deps.ignoreUnits the units not counted as host jobs
 * @param prefix the project's unit-name prefix
 */
function runningJobs({ run, ignoreUnits = [] }: DrainDeps, prefix: string): string[] {
  const units = rebootUnits(prefix);
  const excused = [units.rebootService, units.interruptibleService, ...ignoreUnits];
  const listing = run(["systemctl", "--user", "list-units", units.hostJobs, UPDATER_SERVICE, "--state=activating", "--no-legend", "--plain"]);
  return listing.split("\n").map((line) => line.trim().split(/\s+/))
    .filter(([unit, , , sub]) => unit && !excused.includes(unit) && !sub?.startsWith("auto-restart"))
    .map(([unit]) => unit);
}

/**
 * What was put back after no reboot, of what this host had to put back. PURE.
 * @param stopped the host and what could not be put back
 */
export function putBackWords(stopped: StillStopped): string {
  const timer = stopped.host?.mode === "org" && stopped.timerRestartError === undefined ? ["the timer is started again"] : [];
  const starts = stopped.host?.servesTickets && stopped.holdReleaseError === undefined ? ["the board's starts are released"] : [];
  return [...timer, ...starts].map((part) => `, ${part}`).join("");
}

/**
 * The warnings for what could NOT be put back. PURE.
 * @param stopped the host and what could not be put back
 */
export function notPutBack(stopped: StillStopped): string {
  const { host, timerRestartError, holdReleaseError } = stopped;
  const timer = host === undefined || timerRestartError === undefined ? ""
    : ` !! THE TICK TIMER IS NOT RUNNING: \`systemctl --user start ${rebootUnits(host.prefix).tickTimer}\` (${timerRestartError}).`;
  const starts = holdReleaseError === undefined ? "" : ` !! THE BOARD'S STARTS ARE STILL HELD, until the hold runs out (${holdReleaseError}).`;
  return `${timer}${starts}`;
}

/**
 * What stays stopped or held until the boot. PURE.
 * @param host the host that is rebooting
 */
export function untilBoot(host: RebootHost | undefined): string {
  const timer = host?.mode === "org" ? "; the tick timer stays stopped until boot starts it" : "";
  return host?.servesTickets ? `${timer}; the board starts nothing until the boot` : timer;
}
