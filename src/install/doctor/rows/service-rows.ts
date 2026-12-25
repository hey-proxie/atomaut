// @ts-check
/**
 * CHECK THAT EACH SERVICE IS REGISTERED AND ANSWERS.
 */

import type { DoctorDeps } from "../doctor-dependencies.types.ts";
import { ok, withRepair, warned, failed } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { startRepair } from "../atomaut-repairs.ts";
import type { ServiceName, ServiceState } from "../../service.ts";

/**
 * The auto-update service is registered, or a person said that it is off on purpose (HEY-280): `doctor --fix` does not turn that back on.
 * @param deps the machine
 */
export function autoUpdateCheck(deps: DoctorDeps): Check {
  const state = deps.serviceState("auto-update");
  if (state === "not-registered" && deps.updatesOff()) return ok("auto-update service", "updates are off on purpose; `atomaut start auto-update` turns them on");
  return registeredCheck("auto-update", deps, { what: "it runs `atomaut update` every ten minutes", state });
}

/**
 * The watchdog service is registered, or a warning that a stalled board will wait for a person: the update registers it, and `--no-auto-update` or a ui-only machine leaves it to `atomaut start watchdog` (A11-363).
 * @param deps the machine
 */
export function watchdogCheck(deps: DoctorDeps): Check {
  const registered = registeredCheck("watchdog", deps, { what: "it restarts the instance when it stalls, checking every minute" });
  if (registered.ok) return registered;
  return registered.detail.includes("not registered")
    ? withRepair(warned("watchdog service", "the watchdog service is not registered, so a stalled board waits for a person to restart it", "run `atomaut start watchdog`"), startRepair(deps, "watchdog", "not-registered")) : registered;
}

/**
 * Whether `name` is registered, and loads: a unit systemd refuses is said with the line it refused.
 * @param name the service to check
 * @param deps the machine
 * @param options the check's optional texts
 * @param options.what what the service does, added to an ok row when given
 * @param options.state the service's state, read from the machine when not given
 */
export function registeredCheck(name: ServiceName, deps: DoctorDeps, { what = "", state = deps.serviceState(name) }: Readonly<{ what?: string; state?: ServiceState }> = {}): Check {
  const problem = deps.unitProblem(name);
  if (problem !== null) return withRepair(failed(`${name} service`, problem, `run \`atomaut start ${name}\`, which writes the unit again`), startRepair(deps, name, state));
  return state === "not-registered"
    ? withRepair(failed(`${name} service`, `the ${name} service is not registered`, `run \`atomaut start ${name}\``), startRepair(deps, name, state))
    : ok(`${name} service`, `the ${name} service is registered and ${state}${what === "" ? "" : `: ${what}`}`);
}

/**
 * Whether `name` is registered, and whether its port answers. The port is asked either way: a service started by hand answers without being
 * registered, and saying nothing answers then sends the person after a problem they do not have. A service started by hand answers on the port, and which process to stop is not known here, so that row has no repair.
 * @param name the service to check
 * @param port the port the service answers on
 * @param options the state the row read and the machine
 * @param options.state the service's state as the row read it
 * @param options.deps the machine
 */
export async function serviceChecks(name: ServiceName, port: number, { state, deps }: { state: ServiceState; deps: DoctorDeps }): Promise<Check[]> {
  const problem = deps.unitProblem(name);
  const answering = await deps.answers(port);
  return [
    registrationRow({ name, port, state, problem, answering, deps }),
    answeringRow({ name, port, state, answering, deps }),
  ];
}

function registrationRow({ name, port, state, problem, answering, deps }: Readonly<{ name: ServiceName; port: number; state: ServiceState; problem: string | null; answering: boolean; deps: DoctorDeps }>): Check {
  const start = `run \`atomaut start ${name}\``;
  const notRegistered = answering
    ? failed(`${name} service`, `the ${name} service is not registered, but something answers on port ${port}: probably one started by hand`,
      `stop the one started by hand, then ${start}, so it starts at login and restarts after a crash`)
    : withRepair(failed(`${name} service`, `the ${name} service is not registered`, start), startRepair(deps, name, state));
  if (problem !== null) return withRepair(failed(`${name} service`, problem, `${start}, which writes the unit again`), startRepair(deps, name, state));
  return state === "not-registered" ? notRegistered : ok(`${name} service`, `the ${name} service is registered and ${state}`);
}

function answeringRow({ name, port, state, answering, deps }: Readonly<{ name: ServiceName; port: number; state: ServiceState; answering: boolean; deps: DoctorDeps }>): Check {
  const start = `run \`atomaut start ${name}\``;
  return answering
    ? ok(`${name} answering`, `http://127.0.0.1:${port} answers`)
    : withRepair(failed(`${name} answering`, `nothing answers on http://127.0.0.1:${port}`, state === "running" ? `read the service's log, then ${start} to restart it` : start), startRepair(deps, name, state));
}
