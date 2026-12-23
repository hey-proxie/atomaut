/**
 * What an update does for a terminal that an older copy of itself kept off its port (HEY-296): end the copy and start the unit again.
 *
 * ONLY A UNIT THAT IS TO RUN IS HELPED. A copy is never ended where nothing replaces it: the unit must be registered, enabled and not `inactive`, which is how a person's `atomaut stop terminal`, or a
 * stop by hand, leaves it. A unit that failed at its restart limit, or is between two restarts, is started again once the port is free.
 *
 * What it says goes to `warn` and is never returned: a returned line restarts the tool's services, and a port another program holds would do that at every update.
 * @module
 */
import { restartService, ServiceRefusal, unitFor, type ServiceDeps, type Unit } from "../service.ts";
import { attempt } from "../../lib/attempt.ts";

/**
 * Ends the older copy that holds the terminal's port on `services`, and starts the unit again (`restartService` frees the port first). A holder it does not end is said, and the unit is left as it is.
 * Never throws: what failed is said on `warn`.
 * @param services the machine
 * @param warn where the lines go
 */
export function replaceOldTerminal(services: ServiceDeps, warn: (line: string) => void): void {
  const { portHost } = services;
  if (services.platform !== "linux" || portHost === undefined) return;
  const done = attempt(() => {
    const unit = registeredTerminal(services);
    if (unit === null || !isToRun(unit, services)) return;
    restartService("terminal", { ...services, portHost: { ...portHost, say: (line) => warn(`atomaut update: ${line}`) } }, { onlyWhenFreed: true });
  });
  if (!done.ok) warn(`atomaut update: the terminal was not moved off its old copy: ${(done.error as Error).message}`);
}

/** The terminal's unit when `services` has it registered and it has something to run, else null. */
function registeredTerminal(services: ServiceDeps): Unit | null {
  try {
    const unit = unitFor("terminal", services);
    return services.exists(unit.path) && unit.unrunnable === undefined ? unit : null;
  } catch (err) {
    if (err instanceof ServiceRefusal) return null;
    throw err;
  }
}

/** Whether `services` says `unit` is to run: enabled, and not stopped. */
function isToRun(unit: Unit, services: ServiceDeps): boolean {
  const answer = (question: "is-enabled" | "is-active") => services.run("systemctl", ["--user", question, unit.id]).stdout.trim();
  return answer("is-enabled") === "enabled" && answer("is-active") !== "inactive";
}
