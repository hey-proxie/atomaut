// @ts-check
/**
 * What the drained kernel reboot stops, holds and waits for on the host it runs on (HEY-344): the unit names under the host's prefix, the board's starts on a host that serves
 * tickets, and everything mid-turn. `host-kernel.ts` owns the reboot itself.
 */
import type { readAgents } from "../../agents/herdr-agents.ts";
import { describe } from "../../host/hang-settings.ts";
import { homeHostConfig, readUnitsDeclaration } from "../../host/host-config.ts";
import { renderedName } from "../../host-config/unit-templates.ts";
import { hostModeOf } from "../../host-units/host-mode.ts";
import type { Act, DrainDependencies, PollState, PollStep, RebootHost, StillStopped } from "./reboot-drain.types.ts";

const MINUTE_MS = 60_000;
/** How long a busy seat or a running job may hold the reboot before it is DEFERRED (what was stopped is put back and the deferral said). */
export const DRAIN_BOUND_MS = 30 * MINUTE_MS;
export const DRAIN_POLL_MS = 30_000;
/** How long past the drain bound a hold on the board's starts lasts if nothing removes it. */
const HOLD_SLACK_MS = 5 * MINUTE_MS;
/** The tool's own updater, which is no project unit: it runs under this name whatever the prefix, and a reboot mid-update would cut it. */
const UPDATER_SERVICE = "atomaut-auto-update.service";

/** Read when a reboot or a read-back runs, never at import: `host:check` imports these modules and must load on a host with no declaration. */
export function liveRebootHost(): RebootHost {
  const host = homeHostConfig();
  return { prefix: readUnitsDeclaration().prefix, mode: hostModeOf(host).mode, servesTickets: host.servesTickets === true };
}

/**
 * Holds the board's starts on a host that serves tickets.
 * @param dependencies the seams the reboot runs through
 * @param host the host being drained
 * @returns why they are not held, or nothing
 */
export function holdStarts(dependencies: DrainDependencies, host: RebootHost): string | undefined {
  if (!host.servesTickets) return undefined;
  return failureOf(() => dependencies.hold.write(dependencies.now(), dependencies.now() + DRAIN_BOUND_MS + HOLD_SLACK_MS));
}

/**
 * Runs `act`, and says why it failed.
 * @param act what to run
 * @returns why it threw, or nothing
 */
export function failureOf(act: Act): string | undefined {
  try { act(); return undefined; } catch (error) { return describe(error); }
}

/**
 * Releases the board's starts, when this host had held them.
 * @param dependencies the seams the reboot runs through
 * @param host the host that is not rebooting
 */
export function putBack(dependencies: DrainDependencies, host: RebootHost): Omit<StillStopped, "host"> {
  return { holdReleaseError: host.servesTickets ? failureOf(() => dependencies.hold.clear()) : undefined };
}

/**
 * Poll until nothing holds, or the bound passes. A host that serves tickets needs TWO clear readings in a row: a pass of the board that began before its starts were held can still start a run after the first.
 * @param dependencies the seams the reboot runs through
 * @param host the host being drained
 * @returns what still held at the end (empty: drained)
 */
export function waitUntilDrained(dependencies: DrainDependencies, host: RebootHost): Promise<string[]> {
  return poll(dependencies, host, { deadline: dependencies.now() + DRAIN_BOUND_MS, clear: 0 });
}

async function poll(dependencies: DrainDependencies, host: RebootHost, { deadline, clear }: PollState): Promise<string[]> {
  let step = await pollStep(dependencies, host, { deadline, clear });
  while (!step.done) step = await pollStep(dependencies, host, { deadline, clear: step.clear });
  return step.held;
}

/**
 * One reading of the poll: the end of it, with what still held, or the clear count to carry to the next reading.
 * @param dependencies the seams the reboot runs through
 * @param host the host being drained
 * @param state the bound the poll ends at, and the clear readings so far
 * @param state.deadline the instant the poll gives up at
 * @param state.clear the clear readings so far
 */
async function pollStep(dependencies: DrainDependencies, host: RebootHost, { deadline, clear }: PollState): Promise<PollStep> {
  const held = whatHolds(dependencies, host);
  const clearNow = held.length === 0 ? clear + 1 : 0;
  if (clearNow === (host.servesTickets ? 2 : 1)) return { done: true, held: [] };
  if (dependencies.now() >= deadline) return { done: true, held: held.length > 0 ? held : ["idle for one reading only when the drain bound ended"] };
  await dependencies.sleep(DRAIN_POLL_MS);
  return { done: false, clear: clearNow };
}

/**
 * WHAT HOLDS A REBOOT: a host job (a `<prefix>*.service`, or the tool's updater, still `activating`, which is how a oneshot job shows while it runs), on an org-mode host a seat mid-turn (`working`), and on one that serves tickets
 * what {@link DrainDependencies.ticketHolds} says. `blocked` and `idle` and `done` are not a turn in progress, and `unknown` is a workspace with no agent in it. A listing that could not be
 * read HOLDS the reboot: unknown is not idle.
 * @param dependencies the seams the reboot runs through
 * @param host the host being drained
 */
export function whatHolds(dependencies: DrainDependencies, host: RebootHost): string[] {
  const { ignoreSeats = [] } = dependencies;
  const seats = host.mode === "org" ? seatHolds(dependencies.agents(), ignoreSeats) : [];
  const tickets = host.servesTickets ? dependencies.ticketHolds(ignoreSeats) : [];
  return [...seats, ...tickets, ...jobHolds(dependencies, host.prefix)];
}

function seatHolds(seats: ReturnType<typeof readAgents>, ignoreSeats: readonly string[]): string[] {
  if (seats === null) return ["NOT READ: herdr's workspace listing"];
  return seats.filter((a) => a.status === "working" && !ignoreSeats.includes(a.label)).map((a) => `seat ${a.label} is mid-turn`);
}

function jobHolds(dependencies: DrainDependencies, prefix: string): string[] {
  try { return runningJobs(dependencies, prefix).map((unit) => `host job ${unit} is running`); } catch (error) { return [`NOT READ: the host jobs (${describe(error)})`]; }
}

/**
 * The units starting now. One systemd is about to start again (`auto-restart`, listed as `activating`) is no job: a service that keeps failing would block the reboot for as long as it fails.
 * @param dependencies the seams the reboot runs through
 * @param dependencies.run runs systemctl
 * @param dependencies.ignoreUnits the units not counted as host jobs
 * @param prefix the project's unit-name prefix
 */
function runningJobs({ run, ignoreUnits = [] }: DrainDependencies, prefix: string): string[] {
  const units = rebootUnits(prefix);
  const excused = new Set([units.rebootService, units.interruptibleService, ...ignoreUnits]);
  const listing = run(["systemctl", "--user", "list-units", units.hostJobs, UPDATER_SERVICE, "--state=activating", "--no-legend", "--plain"]);
  return listing.split("\n").map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields[0] && !excused.has(fields[0]) && !fields[3]?.startsWith("auto-restart"))
    .map(([unit]) => unit);
}

/**
 * The units the reboot names, as the installer renders them under `prefix`.
 * - `rebootService` runs `--reboot` on a clock. A oneshot shows as `activating` while it runs, which counts as a host job, so unexcused it would hold its own reboot.
 * - `interruptibleService` is the compile cache janitor, which holds no reboot: it removes one file at a time and finishes a half-removed folder on its next run.
 * @param prefix the project's unit-name prefix
 */
export function rebootUnits(prefix: string) {
  const unit = (name: string) => renderedName(`${name}.in`, prefix);
  return { rebootService: unit("kernel-reboot.service"),
    interruptibleService: unit("compile-cache-prune.service"), hostJobs: `${prefix}*.service` };
}

/**
 * What was put back after no reboot, of what this host had to put back. PURE.
 * @param stopped the host and what could not be put back
 */
export function putBackWords(stopped: StillStopped): string {
  return stopped.host?.servesTickets && stopped.holdReleaseError === undefined ? ", the board's starts are released" : "";
}

/**
 * The warning for a hold that could NOT be released. PURE.
 * @param stopped what could not be put back
 * @param stopped.holdReleaseError why the board's starts are still held, when they are
 */
export function notPutBack({ holdReleaseError }: StillStopped): string {
  return holdReleaseError === undefined ? "" : ` !! THE BOARD'S STARTS ARE STILL HELD, until the hold runs out (${holdReleaseError}).`;
}

/**
 * What stays held until the boot. PURE.
 * @param host the host that is rebooting
 */
export function untilBoot(host: RebootHost | undefined): string {
  return host?.servesTickets ? "; the board starts nothing until the boot" : "";
}
