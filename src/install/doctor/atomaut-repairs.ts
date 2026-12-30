// @ts-check
/**
 * The repairs that run an `atomaut` command.
 */

import type { Repair, RepairRuns } from "../../plugins/manifest/doctor.types.ts";
import type { ServiceName, ServiceState } from "../service.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import { agentOrgRepair } from "./doctor-repair/repair-makers.ts";

/**
 * The repair that runs `atomaut <args>`, or undefined on a machine whose dependencies give no repairs.
 * @param dependencies the doctor's dependencies, whose repairs say whether this machine gives any
 * @param commandArguments the atomaut arguments to run
 * @param runs what the run holds back for, if anything
 */
export const toolRepair = (dependencies: Pick<DoctorDependencies, "repairs">, commandArguments: readonly string[], runs?: RepairRuns): Repair | undefined => (dependencies.repairs === undefined ? undefined : agentOrgRepair(dependencies.repairs, commandArguments, runs));

/**
 * The repair that runs `atomaut update`, which the update itself never runs (A11-500).
 * @param dependencies the doctor's dependencies, whose repairs say whether this machine gives any
 */
export const updateRepair = (dependencies: Pick<DoctorDependencies, "repairs">): Repair | undefined => toolRepair(dependencies, ["update"], "update");

/**
 * The repair of a service row: `atomaut start <name>`, which writes the unit again and starts it. Starting a RUNNING instance restarts it, and a herdr server in its cgroup ends with it, so that start waits for no
 * live run; one that is not running has no run to interrupt (the watchdog restarts a stalled one meanwhile). A service that is NOT RUNNING, stopped or never registered, may be a person's choice (`atomaut stop`,
 * `onboard --no-terminal` or `--no-auto-update`, a machine that runs only the ui), so the update does not start it, and `doctor --fix` does.
 * @param dependencies the doctor's dependencies, whose repairs say whether this machine gives any
 * @param name the service to start
 * @param state the service's state as the row read it
 */
export const startRepair = (dependencies: DoctorDependencies, name: ServiceName, state: ServiceState): Repair | undefined =>
  toolRepair(dependencies, ["start", name], startRuns(name, state));

/**
 * What a service's start holds back for: a start of a service that is not running, a restart of a running instance, or nothing (a restart of another running service).
 * @param name the service to start
 * @param state the service's state as the row read it
 */
function startRuns(name: ServiceName, state: ServiceState): RepairRuns | undefined {
  if (state !== "running") return "start";
  return name === "instance" ? "restart" : undefined;
}
