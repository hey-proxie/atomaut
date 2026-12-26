import type { Placement } from "./writer-placement.types.ts";

/**
 * The placement a form implies when its request names none: `manual` when it names any of its five choices, else `auto`.
 *
 * @param form the new-ticket request's choices, keyed by field name
 */
export const placementOf = (form: Readonly<Record<string, unknown>>): Placement => (Object.keys(form).length === 0 ? "auto" : "manual");
