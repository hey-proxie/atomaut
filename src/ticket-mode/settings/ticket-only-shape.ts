/**
 * The shape of a ticket-only host file, the one rule `project-config.ts` and the Settings page's readers share.
 * It imports only `json-value.ts`, so the readers that avoid loading the project declaration (it resolves at import, and a ticket-only machine has none) can ask it.
 * @module
 */
import { isObject } from "../settings-view/json-value.ts";

/** What `HOME_CHECKOUT` is for a ticket-only host (`isTicketOnlyHost`): there is no project checkout, so nothing may be read from one. Here, in a leaf, so a reader that must not load `project-config.ts` can name it. */
export const TICKET_ONLY_CHECKOUT = "";

/** Whether the parsed host file `host` is a ticket-only host's: a `tickets` block, no `primary`, and no projects (`projects` absent or an empty list). */
export function hasTicketOnlyShape(host: unknown): boolean {
  if (!isObject(host) || Object.hasOwn(host, "primary") || !isObject(host.tickets)) return false;
  return !Object.hasOwn(host, "projects") || (Array.isArray(host.projects) && host.projects.length === 0);
}
