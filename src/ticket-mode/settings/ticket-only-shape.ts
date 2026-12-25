/**
 * The shape of a ticket-only host file, the one rule `project-config.ts` and the Settings page's readers share.
 * It imports only `json-value.ts`, so the readers that avoid loading the project declaration (it resolves at import, and a ticket-only machine has none) can ask it.
 * @module
 */
import { isObject } from "../settings-view/json-value.ts";
import type { ProjectList, ProjectsField } from "./ticket-only-shape.types.ts";

/** What `HOME_CHECKOUT` is for a ticket-only host (`isTicketOnlyHost`): there is no project checkout, so nothing may be read from one. Here, in a leaf, so a reader that must not load `project-config.ts` can name it. */
export const TICKET_ONLY_CHECKOUT = "";

/**
 * Whether the parsed host file `host` is a BARE host file (HEY-374): an object with a `clones` object, no `tickets`, no `primary`, and `projects` absent or an empty list. It declares no project and
 * no board, so it is a host with no project, as a ticket-only one is. A file with no `clones` (`{}`, or one that lost its contents) is not bare and refuses as before.
 */
export function hasBareShape(host: unknown): boolean {
  if (!isObject(host) || !isObject(host.clones)) return false;
  return !hasBoardOrPrimary(host) && hasNoProjects(host);
}

const hasBoardOrPrimary = (host: object): boolean => Object.hasOwn(host, "primary") || Object.hasOwn(host, "tickets");

const hasNoProjects = (host: object): boolean => !Object.hasOwn(host, "projects") || (Array.isArray((host as ProjectsField).projects) && (host as ProjectList).projects.length === 0);

/** Whether the parsed host file `host` is a ticket-only host's: a `tickets` block, no `primary`, and no projects (`projects` absent or an empty list). */
export function hasTicketOnlyShape(host: unknown): boolean {
  if (!isObject(host) || Object.hasOwn(host, "primary") || !isObject(host.tickets)) return false;
  return hasNoProjects(host);
}
