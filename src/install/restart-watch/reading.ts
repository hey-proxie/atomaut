/**
 * HOW OFTEN THE SERVICE MANAGER HAS STARTED EACH SERVICE THAT RUNS ALL THE TIME (HEY-374). An interval job's scheduled run is not a restart, so `watchdog` and `auto-update` are not read.
 * @module
 */
import { attempt } from "../../lib/attempt.ts";
import { type ServiceDeps as ServiceDependencies, type ServiceName, type Unit, unitFor } from "../service.ts";
import { launchdTarget } from "../service/unit-files.ts";
import type { Figures, Printed, Reading } from "./reading.types.ts";

export const WATCHED_SERVICES: readonly ServiceName[] = Object.freeze(["herdr", "instance", "ui", "terminal", "listener"]);

/**
 * The reading of each watched service that is registered and answers. A field that is missing means no reading.
 * @param services the machine
 */
export function readServices(services: ServiceDependencies): Reading[] {
  return WATCHED_SERVICES.flatMap((service) => {
    const read = attempt(() => readOne(service, services));
    return read.ok && read.value !== null ? [read.value] : [];
  });
}

function readOne(service: ServiceName, services: ServiceDependencies): Reading | null {
  const unit = unitFor(service, services);
  if (!services.exists(unit.path)) return null;
  const figures = unit.manager === "launchd" ? launchdFigures(unit, services) : systemdFigures(unit, services);
  return figures === null ? null : { service, unit, ...figures };
}

function launchdFigures(unit: Unit, services: ServiceDependencies): Figures | null {
  const printed = services.run("launchctl", ["print", launchdTarget(unit, services)]);
  if (printed.status !== 0) return null;
  const { stdout } = printed;
  return figuresOf({ runs: /^\s*runs = (\d+)\s*$/m.exec(stdout)?.[1], exit: /^\s*last exit code = (\d+|\(never exited\))/m.exec(stdout)?.[1], stated: /^\s*state = /m.test(stdout), running: /^\s*state = running\s*$/m.test(stdout) });
}

function systemdFigures(unit: Unit, services: ServiceDependencies): Figures | null {
  const shown = services.run("systemctl", ["--user", "show", unit.id, "--property=NRestarts,ExecMainStatus,ActiveState"]);
  if (shown.status !== 0) return null;
  const { stdout } = shown;
  return figuresOf({ runs: /^NRestarts=(\d+)$/m.exec(stdout)?.[1], exit: /^ExecMainStatus=(\d+)$/m.exec(stdout)?.[1], stated: /^ActiveState=/m.test(stdout), running: /^ActiveState=active$/m.test(stdout) });
}

/** The figures of a job whose `runs`, last `exit` and state are all `stated`, else null; `running` says that it runs now. An `exit` of `(never exited)` is stated, and is no error. */
function figuresOf({ runs, exit, stated, running }: Printed): Figures | null {
  if (runs === undefined || exit === undefined || !stated) return null;
  return { runs: Number(runs), lastExit: Number(exit) || 0, running };
}
