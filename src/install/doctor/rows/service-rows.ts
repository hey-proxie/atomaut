// @ts-check
/**
 * CHECK THAT EACH SERVICE IS REGISTERED AND ANSWERS.
 */

import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { ok, withRepair, warned, failed } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { startRepair } from "../atomaut-repairs.ts";
import type { ServiceName } from "../../service.ts";
import type { AnsweringRowInput, RegisteredCheckOptions, RegistrationRowInput, ServiceRowsOptions } from "./service-rows.types.ts";

/**
 * The auto-update service is registered, or a person said that it is off on purpose (HEY-280): `doctor --fix` does not turn that back on.
 * @param dependencies the machine
 */
export function autoUpdateCheck(dependencies: DoctorDependencies): Check {
  const state = dependencies.serviceState("auto-update");
  if (state === "not-registered" && dependencies.updatesOff()) return ok("auto-update service", "updates are off on purpose; `atomaut start auto-update` turns them on");
  return registeredCheck("auto-update", dependencies, { what: "it runs `atomaut update` every ten minutes", state });
}

/**
 * The watchdog service is registered, or a warning that a stalled board will wait for a person: the update registers it, and `--no-auto-update` or a ui-only machine leaves it to `atomaut start watchdog` (A11-363).
 * @param dependencies the machine
 */
export function watchdogCheck(dependencies: DoctorDependencies): Check {
  const registered = registeredCheck("watchdog", dependencies, { what: "it restarts the instance when it stalls, checking every minute" });
  if (registered.ok) return registered;
  return registered.detail.includes("not registered")
    ? withRepair(warned("watchdog service", "the watchdog service is not registered, so a stalled board waits for a person to restart it", "run `atomaut start watchdog`"), startRepair(dependencies, "watchdog", "not-registered")) : registered;
}

/**
 * Whether `name` is registered, and loads: a unit systemd refuses is said with the line it refused.
 * @param name the service to check
 * @param dependencies the machine
 * @param options the check's optional texts
 * @param options.what what the service does, added to an ok row when given
 * @param options.state the service's state, read from the machine when not given
 */
export function registeredCheck(name: ServiceName, dependencies: DoctorDependencies, { what = "", state = dependencies.serviceState(name) }: RegisteredCheckOptions = {}): Check {
  const problem = dependencies.unitProblem(name);
  if (problem !== null) return withRepair(failed(`${name} service`, problem, `run \`atomaut start ${name}\`, which writes the unit again`), startRepair(dependencies, name, state));
  return state === "not-registered"
    ? withRepair(failed(`${name} service`, `the ${name} service is not registered`, `run \`atomaut start ${name}\``), startRepair(dependencies, name, state))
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
export async function serviceChecks(name: ServiceName, port: number, { state, deps: dependencies }: ServiceRowsOptions): Promise<Check[]> {
  const problem = dependencies.unitProblem(name);
  const answering = await dependencies.answers(port);
  return [
    registrationRow({ name, port, state, problem, answering, dependencies }),
    answeringRow({ name, port, state, answering, dependencies }),
  ];
}

function registrationRow({ name, port, state, problem, answering, dependencies }: RegistrationRowInput): Check {
  const start = `run \`atomaut start ${name}\``;
  const notRegistered = answering
    ? failed(`${name} service`, `the ${name} service is not registered, but something answers on port ${port}: probably one started by hand`,
      `stop the one started by hand, then ${start}, so it starts at login and restarts after a crash`)
    : withRepair(failed(`${name} service`, `the ${name} service is not registered`, start), startRepair(dependencies, name, state));
  if (problem !== null) return withRepair(failed(`${name} service`, problem, `${start}, which writes the unit again`), startRepair(dependencies, name, state));
  return state === "not-registered" ? notRegistered : ok(`${name} service`, `the ${name} service is registered and ${state}`);
}

function answeringRow({ name, port, state, answering, dependencies }: AnsweringRowInput): Check {
  const start = `run \`atomaut start ${name}\``;
  return answering
    ? ok(`${name} answering`, `http://127.0.0.1:${port} answers`)
    : withRepair(failed(`${name} answering`, `nothing answers on http://127.0.0.1:${port}`, state === "running" ? `read the service's log, then ${start} to restart it` : start), startRepair(dependencies, name, state));
}
