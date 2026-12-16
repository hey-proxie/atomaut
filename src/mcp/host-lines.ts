// @ts-check
// module: `board_status`'s host lines (A11-478) -- the host's load against its cores, each agent-org service's state, the deployed version against the newest release, and when auto-update last ran -- PURE
//
// They come from the board's `GET /api/host` (`host-route.ts`). A load past the cores is said with what it does (`fill` starts nothing while it lasts, `pool-start.ts`), and a service that is not running is listed
// first, in capitals, so it is seen. The version and the last check are the update status file's, as `doctor`'s `update lag` reads it. A route that fails is one line that says so; the rest of `board_status` stands.
import type { ServiceRow, HostRead } from "../ticket-mode/host-route.ts";
import type { StatusFile } from "../install/update-safety.ts";
import { compareReleaseTags, isReleaseTag } from "../lib/release-tag.ts";
import type { HostMemory } from "../ticket-mode/host-memory/reading.ts";
import { amountWords, gbWords, HOLD_AT_PERCENT, LIFT_UNDER_PERCENT, MEMORY_HOLD_PREFIX, percentWords, startsHold, usedPercent } from "../ticket-mode/host-memory/words.ts";
import { agoWords } from "./cap.ts";

/** When the lines are said, and why the board holds every start, when `/api/health` says it does. */
type Said = Readonly<{ now: number; holding?: string | null }>;

/** `board_status`'s host lines from `host`, or the one line that says `/api/host` could not be read and why (`failure`), as at `now` while `holding` is why nothing starts. PURE. */
export function hostLines(host: HostRead | null, failure: string | null, { now, holding = null }: Said): string[] {
  if (host === null) return [`Host: unknown (/api/host: ${failure ?? "not served"})`];
  return [loadLine(host), ...memoryLines(host, holding), servicesLine(host.services), versionLine(host.update), autoUpdateLine(host.update, now)];
}

/** The line of `memory`: what is used, the run of `runs` that uses most, and that the board starts nothing while `holding` says the memory hold stands. None from a board that serves no memory. PURE. */
function memoryLines({ memory, runs }: HostRead, holding: string | null): string[] {
  if (memory === undefined) return [];
  if ("unavailable" in memory) return [`Memory: unknown (${memory.unavailable})`];
  const top = runs?.[0];
  const largest = top === undefined ? "" : `; largest run ${top.run} (${gbWords(top.bytes)})`;
  return [`Memory: ${percentWords(memory)} used ${amountWords(memory)}${largest}${heldWords(memory, holding)}`];
}

/** How the line of `memory` ends while `holding` says the memory hold stands, else nothing. PURE. */
function heldWords(memory: HostMemory, holding: string | null): string {
  if (holding?.startsWith(MEMORY_HOLD_PREFIX) !== true) return "";
  const stands = startsHold(usedPercent(memory)) ? `at or past ${HOLD_AT_PERCENT}%` : `not yet under ${LIFT_UNDER_PERCENT}%`;
  return `, ${stands}: the board starts nothing`;
}

/** The auto-update line: when it last checked, from the status file's `checkedAt`. PURE. */
function autoUpdateLine(update: StatusFile, now: number): string {
  if (update.kind === "absent") return "Auto-update: has not run yet";
  if (update.kind === "unreadable") return `Auto-update: status unreadable: ${update.why}`;
  const at = Date.parse(update.status.checkedAt);
  if (Number.isNaN(at)) return `Auto-update: last checked at ${update.status.checkedAt}`;
  return `Auto-update: last checked ${agoWords(at, now)} ago (${new Date(at).toISOString().slice(0, 16)}Z)`;
}

/** The version line: what is deployed against the newest release, from the update status file. PURE. */
function versionLine(update: StatusFile): string {
  if (update.kind === "absent") return "Version: unknown until auto-update has run";
  if (update.kind === "unreadable") return "Version: unknown (the update status is unreadable)";
  const { channel, installed, latest, latestSince } = update.status;
  if (channel === "main") return `Version: follows main at ${installed}`;
  const newest = installed === latest || (isReleaseTag(installed) && isReleaseTag(latest) && compareReleaseTags(latest, installed) <= 0);
  return newest ? `Version: ${installed} deployed, which is the newest release` : `Version: ${installed} deployed, newest release ${latest} (behind since ${latestSince})`;
}

/** The services nobody is told to have: the voice listener is switched on on purpose (`agent-org start listener`), so a machine that never did is not missing it. */
const OPTIONAL_SERVICES: readonly string[] = ["listener"];

/** The services line: those not running first, then the rest, each in `SERVICE_NAMES`' order. An optional service that is not registered is left out. PURE. */
function servicesLine(all: readonly ServiceRow[]): string {
  const services = all.filter(({ name, state }) => !(OPTIONAL_SERVICES.includes(name) && state === "not-registered"));
  const down = services.filter(({ state }) => state !== "running");
  const up = services.filter(({ state }) => state === "running");
  return `Services: ${[...down, ...up].map(serviceWords).join(", ")}`;
}

/** A service in words: `instance running`, or one that is not running in capitals, with why when its state is unknown. PURE. */
function serviceWords({ name, state, why }: ServiceRow): string {
  if (state === "running") return `${name} running`;
  return `${name.toUpperCase()} ${state.replace("-", " ")}${why === undefined ? "" : ` (${why.split("\n")[0].slice(0, 80)})`}`;
}

/** The load line: the 1-minute load of the cores, and that the board starts nothing while the load is past them. PURE. */
function loadLine({ load, cores }: HostRead): string {
  const minute = load[0] ?? 0;
  return `Host: load ${minute.toFixed(1)} (1 min) of ${cores} cores${minute > cores ? ", past them: the board starts nothing" : ""}`;
}
