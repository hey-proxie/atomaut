// @ts-check
/**
 * Free of Node, so the board's page can import it as the server does.
 */

/**
 * Who places a new-ticket request's ticket: `auto` leaves the project, repository, goal, priority and parent to the writer, and `manual` gives
 * the choices the person made, which the writer uses as given and chooses the rest.
 */
export type Placement = "auto" | "manual";

/**
 * The placement a form implies when its request names none: `manual` when it names any of its five choices, else `auto`.
 *
 * @param form the new-ticket request's choices, keyed by field name
 */
export const placementOf = (form: Readonly<Record<string, unknown>>): Placement => (Object.keys(form).length === 0 ? "auto" : "manual");
