/**
 * A folder that stands at both its old and its new path (HEY-364): the update says it once, and `doctor` keeps saying it until a person has merged the two.
 * @module
 */
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { warned } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";

/**
 * One warning for each pair of folders that `dependencies` says both stand, with no repair: which files are still needed is a person's to say.
 *
 * @param dependencies the reader of the standing folders
 */
export const standingFolderChecks = (dependencies: Pick<DoctorDependencies, "standingFolders">): Check[] =>
  dependencies.standingFolders().map(({ what, old, next }) =>
    warned(`${what} ${old}`, `${old} and ${next} are both there, so it was not moved`, `compare ${old} with ${next}, move what is still needed into ${next}, and remove ${old}`));
