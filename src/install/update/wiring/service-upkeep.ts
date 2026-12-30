/** What the update keeps true of the machine's services and plugins: the watchdog, the listener, the runs' slice and the conventions. */
import { join } from "node:path";

import { attempt } from "../../../lib/attempt.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import { messageOf } from "../../doctor/doctor-repair/repair-makers.ts";
import { keepListener } from "../../listener/listener-upkeep.ts";
import { runProgram, stateOfRecord, updateConventions } from "../../programs/plugin-install.ts";
import type { ConventionsUpdate, Run } from "../../programs/plugin-install.types.ts";
import { liveRestartSeams, reportRestarts } from "../../restart-watch/report.ts";
import type { ServiceDependencies } from "../../service.ts";
import { ioWeightWarning, keepRunsSlice, registerService, serviceState } from "../../service.ts";
import type { UpdateDependencies } from "../index.types.ts";

/**
 * The production wiring of the watchdog's upkeep (A11-363): a machine whose instance service is registered and whose watchdog service is not, gets the watchdog registered and started. A watchdog that is registered and stopped
 * is a person's `atomaut stop watchdog`, and is left stopped. Exported so the wiring is tested with stand-in services.
 * @param services the service manager, files and env the wiring runs on
 */
export function watchdogWiring(services: ServiceDependencies): Pick<UpdateDependencies, "watchdog"> {
  return {
    watchdog: () => keepWatchdog(services),
  };
}

function keepWatchdog(services: ServiceDependencies): ConventionsUpdate {
  try {
    if (serviceState("instance", services) === "not-registered" || serviceState("watchdog", services) !== "not-registered") return { said: [], failed: [] };
    return registerWatchdog(services);
  } catch (error) {
    return { said: [], failed: [`the watchdog service could not be registered: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}. Run \`atomaut start watchdog\``] };
  }
}

function registerWatchdog(services: ServiceDependencies): ConventionsUpdate {
  registerService("watchdog", services);
  return { said: ["registered the watchdog service, which restarts the instance when it stalls: `atomaut stop watchdog` turns it off"], failed: [] };
}

/**
 * The production wiring of the listener's upkeep and the restart watch (HEY-374). Exported so the wiring is tested with stand-in services.
 * @param services the service manager, files and env the wiring runs on
 */
export function listenerWiring(services: ServiceDependencies): Pick<UpdateDependencies, "listener" | "restarts"> {
  return { listener: () => keepListener(services), restarts: () => reportRestarts(liveRestartSeams(services)) };
}

/** The production wiring of the runs slice's upkeep (HEY-141) over `services`, so the slice reaches a host that is already installed. Exported so the wiring is tested with stand-in services. */
export function runsSliceWiring(services: ServiceDependencies): Pick<UpdateDependencies, "runsSlice"> {
  return { runsSlice: () => runsSliceUpkeep(services) };
}

/** The upkeep of the runs' slice over `services`: what it wrote and the io warning, or why it could not be set up. */
function runsSliceUpkeep(services: ServiceDependencies): ConventionsUpdate {
  const done = attempt(() => keepRunsSlice(services));
  if (!done.ok) return { said: [], failed: [`the runs' slice could not be set up: ${messageOf(done.error).split("\n", 1)[0]}`] };
  const wrote = done.value.length === 0 ? [] : [`wrote the slice the runs are accounted in: ${done.value.join(", ")}`];
  return { said: [...wrote, ...ioWeightWarning(services)], failed: [] };
}

/**
 * The production wiring of the conventions refresh (A11-145): the plugins of `settings` are refreshed through `claude`. It runs at every update (A11-169): a new run or round loads the new
 * copy, and a running session keeps the one it started with, since Claude Code keeps each version of a plugin in a folder of its own. Exported so the wiring is tested with a fake `claude`.
 * @param settings the plugins the ticket settings name, or null when there are none
 * @param home the user's home folder
 * @param run runs a program, `claude` by default
 */
export function conventionsWiring(settings: Pick<TicketSettings, "plugins"> | null, home: string, run: Run = runProgram): Pick<UpdateDependencies, "conventions"> {
  return {
    conventions: () => (settings === null ? { said: [], failed: [] } : updateConventions(settings.plugins, { run, stateOf: stateOfRecord(home, { record: join(home, ".claude", "plugins", "installed_plugins.json") }) })),
  };
}
