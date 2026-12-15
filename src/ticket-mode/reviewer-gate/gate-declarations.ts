/**
 * What a host must declare for the reviewer gate to load, beyond what the gate's own modules read as they load (HEY-91).
 *
 * @module
 */

import { readFileSync } from "node:fs";
import { roleBriefPath } from "../../project-roles.ts";

/**
 * Throws the refusal of a project whose role briefs, the reviewer's among them, or whose roster of sessions cannot be read. The row-mode modules the gate loaded until HEY-91 read the briefs' folder and
 * `sessions.json` as they were evaluated, so such a host was refused; this keeps the refusal now that the gate loads none of them. `rosterPath` is the roster, and asking for it refuses a project
 * whose briefs' folder is not declared or not there.
 */
export function refuseUnreadableRoles(rosterPath: string = roleBriefPath("sessions.json").absolute): void {
  const { live } = JSON.parse(readFileSync(rosterPath, "utf8"));
  if (!Array.isArray(live)) throw new Error(`${rosterPath} has no \`live\` list of sessions`);
}
