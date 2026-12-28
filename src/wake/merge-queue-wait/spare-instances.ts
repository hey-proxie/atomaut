/**
 * Which engineer roles the roster marks spare.
 */
import { readFileSync } from "node:fs";

import { roleBriefPath } from "../../project/project-roles.ts";
import { familyMember } from "../../pulls/arm-pr-program.ts";
import type { SpareEntries, SpareRoster } from "./spare-instances.types.ts";

/**
 * Is this address a SPARE engineer role -- marked `spare` in the roster, by name or as a member of a marked family?
 * The one question the router's pool and `row-claim`'s second-row refusal both ask (#2407), answered from the FILE and
 * not from a process list, so it holds for an address that has no process yet. A standing engineer is not one.
 *
 *
 * @param label the address asked about
 * @param [path] the roster file; a parameter so a test can hand it a fixture
 */
export function isSpareRole(label: string, path: string | URL = roleBriefPath("sessions.json").absolute): boolean {
  const { addresses, families } = spareEntries(path);
  return addresses.includes(label) || familyMember(label, families) !== null;
}

/**
 * @param path the roster file.
 *
 * @returns the spare roles the file marks:
 *   the addresses it names, and the families it declares
 */
function spareEntries(path: string | URL): SpareEntries {
  const { live } = JSON.parse(readFileSync(path, "utf8")) as SpareRoster;
  const spares = live.filter((s) => s.role === "engineer" && s.spare === true);
  return {
    addresses: spares.filter((s) => s.family === undefined).map((s) => s.name),
    families: spares.flatMap((s) => (s.family === undefined ? [] : [s.family])),
  };
}
