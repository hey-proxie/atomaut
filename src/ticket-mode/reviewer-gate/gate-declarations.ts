/**
 * What a host must declare for the reviewer gate to load, beyond what the gate's own modules read as they load (HEY-91).
 *
 * @module
 */

import { readFileSync } from "node:fs";

import { roleBriefPath } from "../../project/project-roles.ts";

/**
 * Throws the refusal of a project whose role briefs' folder is not declared or not there, or whose roster of sessions in it cannot be read. The row-mode modules the gate loaded until HEY-91 read both
 * as they were evaluated, so such a host was refused; this keeps the refusal now that the gate loads none of them. It reads no role's brief.
 */
export function refuseUnreadableRoles(): void {
  const roster = roleBriefPath("sessions.json").absolute;
  const { live } = JSON.parse(readFileSync(roster, "utf8"));
  if (!Array.isArray(live)) throw new TypeError(`${roster} has no \`live\` list of sessions`);
}
