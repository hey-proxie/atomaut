/** `doctor`'s row for each service that keeps restarting (HEY-374): failing with a sample an hour old or less, a warning when there is none. Doctor only reads, and offers no repair. */
import type { DoctorDeps as DoctorDependencies } from "../doctor/doctor-dependencies.types.ts";
import { failed, warned } from "../doctor/rows/check-row.ts";
import type { Check } from "../doctor/rows/check-row.types.ts";
import { sayRestarting } from "./finding.ts";
import type { Restarting } from "./finding.types.ts";

export function restartChecks(dependencies: Pick<DoctorDependencies, "restartingServices">): Check[] {
  return (dependencies.restartingServices?.() ?? []).map(rowOf);
}

function rowOf(found: Restarting): Check {
  const fix = `${found.readLog}; once the cause is mended run \`atomaut start ${found.service}\`, or \`atomaut stop ${found.service}\` to stop it`;
  return (found.over === "hour" ? failed : warned)(`${found.service} restarts`, sayRestarting(found), fix);
}
