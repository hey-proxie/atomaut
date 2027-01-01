import type { DoctorDependencies } from "./doctor-dependencies.types.ts";

/** Answers what the doctor's report reads of the machine. */
export type MachineReader = () => DoctorDependencies;

/** Whether the process ends at once, as after `--fix --dry-run`, or when nothing is left to do. */
export type DoctorEnd = "now" | "when idle";
