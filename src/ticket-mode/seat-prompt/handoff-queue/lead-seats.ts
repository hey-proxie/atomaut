// @ts-check
/** Who is a lead seat: the roster file this process reads, and what it says of a label. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../../../project/project-config.ts";
import { roleBriefPath } from "../../../project/project-roles.ts";
import type { RosterFile } from "../handoff-queue.types.ts";

/**
 * IS THIS ADDRESS A LEAD SEAT -- a roster role that is not an engineer (`ceo`, `product-manager`, `orchestrator`, `liaison`)? Read from the file,
 * as {@link isPersistentRole} is, so a role added there is covered with no edit here. AN ENGINEER AND A REVIEWER ARE NOT: an unflagged
 * `prompt:session` to `reviewer-<n>` is the re-review request the routing rule tells an author to send after a push, and holding it as an FYI
 * would stall the one order that seat exists to receive.
 * @param label the seat address, checked against the roster
 *  @param [path] the roster file, for a test
 */
export function isLeadSeat(label: string, path: string | URL = sessionsFile()) {
  const { live } = (JSON.parse(readFileSync(path, "utf8")) as RosterFile);
  return live.some((s) => s.name === label && s.role !== "engineer" && s.family === undefined);
}

/** The roster a ticket-only host uses, shipped with the tool: such a host has no project to hold one (HEY-104). */
const TICKET_HOST_ROSTER = fileURLToPath(new URL("../../liaison/sessions.json", import.meta.url));

/**
 * The roster file the seat questions of this process read: the project's `sessions.json`, or on a ticket-only host (its checkout is the blank {@link TICKET_ONLY_CHECKOUT}) the roster the tool ships.
 *
 * A FUNCTION AND NOT A CONSTANT (HEY-104): the project's path is read from its declaration, and a ticket-only host has none, so a constant made `prompt-session.ts` and the listener's real queue
 * throw `ProjectDeclarationRefusalError` when they were imported. Every default parameter that names it calls it per call, so a project host reads exactly the file it read before.
 */
export function sessionsFile(): string {
  return HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? TICKET_HOST_ROSTER : roleBriefPath("sessions.json").absolute;
}
