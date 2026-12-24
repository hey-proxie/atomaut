/**
 * HOW OFTEN THE SERVICE MANAGER HAS STARTED EACH SERVICE THAT RUNS ALL THE TIME (HEY-374). An interval job's scheduled run is not a restart, so `watchdog` and `auto-update` are not read.
 * @module
 */
import { attempt } from "../../lib/attempt.ts";
import { type ServiceDeps, type ServiceName, type Unit, unitFor } from "../service.ts";
import { launchdTarget } from "../service/unit-files.ts";

export const WATCHED_SERVICES: readonly ServiceName[] = Object.freeze(["herdr", "instance", "ui", "terminal", "listener"]);

/** `runs` counts the starts since the job was loaded; `lastExit` is the exit code of the last run, 0 when it never exited; `running` says that it runs now. */
export type Reading = Readonly<{ service: ServiceName; unit: Unit; runs: number; lastExit: number; running: boolean }>;

/**
 * The reading of each watched service that is registered and answers. A field that is missing means no reading.
 * @param services the machine
 */
export function readServices(services: ServiceDeps): Reading[] {
  return WATCHED_SERVICES.flatMap((service) => {
    const read = attempt(() => readOne(service, services));
    return read.ok && read.value !== null ? [read.value] : [];
  });
}

function readOne(service: ServiceName, services: ServiceDeps): Reading | null {
  const unit = unitFor(service, services);
  if (!services.exists(unit.path)) return null;
  const figures = unit.manager === "launchd" ? launchdFigures(unit, services) : systemdFigures(unit, services);
  return figures === null ? null : { service, unit, ...figures };
}

type Figures = Pick<Reading, "runs" | "lastExit" | "running">;

function launchdFigures(unit: Unit, services: ServiceDeps): Figures | null {
  const printed = services.run("launchctl", ["print", launchdTarget(unit, services)]);
  if (printed.status !== 0) return null;
  return figuresOf({ runs: /^\s*runs = (\d+)\s*$/m.exec(printed.stdout), exit: /^\s*last exit code = (\d+)/m.exec(printed.stdout), running: /^\s*state = running\s*$/m.test(printed.stdout) });
}

function systemdFigures(unit: Unit, services: ServiceDeps): Figures | null {
  const shown = services.run("systemctl", ["--user", "show", unit.id, "--property=NRestarts,ExecMainStatus,ActiveState"]);
  if (shown.status !== 0) return null;
  return figuresOf({ runs: /^NRestarts=(\d+)$/m.exec(shown.stdout), exit: /^ExecMainStatus=(\d+)$/m.exec(shown.stdout), running: /^ActiveState=active$/m.test(shown.stdout) });
}

/** The figures of a job that states its `runs`, and is `running` or not; `exit` is absent for a job that has never exited, which is no error. */
function figuresOf({ runs, exit, running }: { runs: RegExpExecArray | null; exit: RegExpExecArray | null; running: boolean }): Figures | null {
  return runs === null ? null : { runs: Number(runs[1]), lastExit: exit === null ? 0 : Number(exit[1]), running };
}
