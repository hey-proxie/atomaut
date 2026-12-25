// @ts-check

import type { ServiceState } from "../../service.ts";
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { ok, warned, withRepair, failed } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { flakesPath } from "../../../ticket-mode/pull-reading/flakes.ts";
import { guardedRepair } from "../doctor-repair.ts";
import type { RepairSeams } from "../doctor-repair.types.ts";
import { healthFlags, CALL_FAILURES_WARN_PER_100 } from "../../../ticket-mode/instance-health/health-flags.ts";
import { loopMinutesPath } from "../../../ticket-mode/instance-health/loop-minutes.ts";
import { loopRows } from "../doctor-loop.ts";
import { textOrNull } from "./host-file-rows.ts";
import { hostCheckHistoryPath } from "../../host/host-check-history.ts";
import { hostHistoryRows } from "../doctor-host-history.ts";
import { pageDrawsPath } from "../../../ticket-mode/page-reports/page-draws-file.ts";
import { drawRows } from "../doctor-draws.ts";
import { reliabilityRows } from "../../../ticket-mode/reliability/rows.ts";
import type { HealthFigures } from "../../../ticket-mode/instance-health/health-figures.types.ts";
import type { HealthFlag } from "../../../ticket-mode/instance-health/health-flags.types.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";

/**
 * The board's health rows' and the reliability rows' figures `instanceState` and `settings` name, read with `dependencies` (A11-363, A11-366): asked once, of a running instance only, else null.
 *
 * @param instanceState the state of the board's service
 * @param settings the board's settings, or null where there is no host file
 * @param dependencies the doctor's dependencies, whose board figures are read
 */
export async function boardFiguresWhenRunning(instanceState: ServiceState, settings: TicketSettings | null, dependencies: DoctorDependencies): Promise<HealthFigures | null> {
  return instanceState === "running" ? await dependencies.boardFigures(settings?.port ?? 4747) : null;
}

/**
 * The `flaky tests` row (A11-300): green while no test has flaked three times in seven days, and otherwise a WARNING (not a failure: the install works) that names each test with how many times it flaked and the fix. The chairman's
 * session files a ticket for each from this list; a worker never does. An unreadable flake log FAILS the row: it is not "nothing flaked". Null where there is no host file to name the board's state.
 * @param settings the board's settings, or null where there is no host file
 * @param dependencies the reader of the flake log, and the repairs it can offer
 */
export function flakyTestsCheck(settings: TicketSettings | null, dependencies: DoctorDependencies): Check | null {
  if (settings === null) return null;
  const { limit, days, tests, unreadable } = dependencies.flakes(settings.stateDir);
  if (unreadable !== undefined) return unreadableFlakesCheck(flakesPath(settings.stateDir), unreadable, dependencies.repairs);
  if (tests.length === 0) return ok("flaky tests", `no test has flaked ${limit} times in ${days} days`);
  const detail = tests.map(({ test, count, check }) => `${test} (${check}) flaked ${count} times`).join("; ");
  return warned("flaky tests", detail, `a test that flakes ${limit} times in ${days} days needs a fix: the chairman's session files a ticket for each one listed (${flakesPath(settings.stateDir)} holds the runs)`);
}

/**
 * An unreadable log is not an empty one: no flake is recorded over it.
 * @param path the flake log that cannot be read
 * @param unreadable why the log cannot be read, as the row shows it
 * @param repairs the repairs the board can offer, when it has any
 */
function unreadableFlakesCheck(path: string, unreadable: string, repairs: RepairSeams | undefined): Check {
  return withRepair(failed("flaky tests", unreadable, `mend or move ${path}: the board records no flake while it cannot be read, and the list of flaky tests is unknown`),
    repairs === undefined ? undefined : guardedRepair(`move ${path} aside, so the board starts a new flake log`, () => `moved ${path} to ${repairs.moveAside(path)}`));
}

/**
 * The board's health figures and the watchdog's record (A11-363): one WARN row for each thing `healthFlags` flags, or one `ok` row that says the figures read well. Asked only of a running instance, and nothing is said when it
 * serves no figures (a version from before them): the instance's own rows say it does not answer.
 * @param settings the board's settings, or null where there is none
 * @param figures the health figures of a running instance, or null when it serves none
 * @param dependencies the reader of the watchdog's record
 */
export function boardHealthChecks(settings: TicketSettings | null, figures: HealthFigures | null, dependencies: DoctorDependencies): Check[] {
  const watchdog = settings === null ? null : dependencies.watchdog(settings.stateDir);
  if (figures === null && watchdog === null) return [];
  const flags = healthFlags(figures, watchdog);
  if (flags.length === 0) return [ok("board health", figures === null ? "the watchdog has restarted nothing" : `loop p99 ${figures.loop.lastMinute.p99Ms} ms over the last minute and ${figures.loop.lastHour.p99Ms} ms over the last hour, and no call failure rate over ${CALL_FAILURES_WARN_PER_100}%`)];
  return flags.map((flag) => warned(`board ${flag.figure}`, flag.text, HEALTH_FIXES[flag.figure]));
}

/**
 * The last hour of the instance's event loop and page reads (HEY-28), from the minutes it keeps in the state directory `settings` names, read through `dependencies`, so with no key and after a restart.
 *
 * @param settings the board's settings, or null where there is no host file
 * @param dependencies the doctor's dependencies, whose clock and file reads are used
 */
export function loopChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Check[] {
  if (settings === null) return [];
  const path = loopMinutesPath(settings.stateDir);
  return loopRows(textOrNull(dependencies, path), dependencies.now(), path);
}

/**
 * What `host:check` said after each update of the last 7 days (HEY-37), from the history the update keeps, read through `dependencies`.
 *
 * @param dependencies the doctor's dependencies, whose clock and file reads are used
 */
export function hostHistoryChecks(dependencies: DoctorDependencies): Check[] {
  const path = hostCheckHistoryPath(dependencies.env, dependencies.home);
  return hostHistoryRows(textOrNull(dependencies, path), dependencies.now(), path);
}

/**
 * The last hour of the draw times the pages reported (HEY-30), from the file `ticket:ui` keeps them in under the state directory `settings` names, read through `dependencies` as the loop rows are.
 *
 * @param settings the board's settings, or null where there is no host file
 * @param dependencies the doctor's dependencies, whose clock and file reads are used
 */
export function drawChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Check[] {
  if (settings === null) return [];
  const path = pageDrawsPath(settings.stateDir);
  return drawRows(textOrNull(dependencies, path), dependencies.now(), path);
}

/** What a person does about each figure `healthFlags` flags, said on its WARN row. */
const HEALTH_FIXES: Readonly<Record<HealthFlag["figure"], string>> = {
  loop: "`GET /api/health` names the calls that held the loop (`blocking`); a synchronous `gh` or `git` on the board's thread is the usual one",
  calls: "a service that fails one call in a hundred is sick or unreachable from this machine; `ticket:serve` says each failure in its log",
  watchdog: "the watchdog's record is `tickets/watchdog.json` in the state directory; each restart is a line of the watchdog's log (`journalctl --user -u atomaut-watchdog` on Linux, `~/.atomaut/logs/watchdog.log` on macOS) with the figure that tripped it",
  reviewers: "each restart is a line of the board's reviewer log (`board_log kind=reviewer`) that says a fresh reviewer was started; a restart followed by a review from the first reviewer is a false end (A11-519)",
};

/**
 * The open board-reliability tickets with their current figures (A11-366): one row each, a warning for a ticket whose figure is at its threshold now, one the board owes a reopen, or one that names no figure. The figures are the ones the
 * board health rows read, asked once of a running instance.
 * @param settings the board's settings, or null where there is none
 * @param figures the health figures, or null when the instance serves none
 * @param dependencies the reader of the board's reliability watches
 */
export function reliabilityChecks(settings: TicketSettings | null, figures: HealthFigures | null, dependencies: DoctorDependencies): Check[] {
  const watches = settings === null ? null : dependencies.reliabilityWatches(settings.stateDir);
  if (watches === null) return [];
  return reliabilityRows(watches, figures).map((row) => (row.warning ? warned(row.name, row.detail, row.fix ?? "") : ok(row.name, row.detail)));
}
