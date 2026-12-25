/**
 * A folder that stands at both its old and its new path (HEY-364): the update says it once, and `doctor` keeps saying it until a person has merged the two.
 * @module
 */
import type { DoctorDeps } from "../doctor-dependencies.types.ts";
import { type Check, warned } from "./check-row.ts";

/** One warning for each pair of folders that `deps` says both stand, with no repair: which files are still needed is a person's to say. */
export const standingFolderChecks = (deps: Pick<DoctorDeps, "standingFolders">): Check[] =>
  deps.standingFolders().map(({ what, old, next }) =>
    warned(`${what} ${old}`, `${old} and ${next} are both there, so it was not moved`, `compare ${old} with ${next}, move what is still needed into ${next}, and remove ${old}`));
