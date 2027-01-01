// @ts-check
/** The client that is too old for `trial` (HEY-558). */

/** The client does not know `trial`: it answered with its general usage line, which names no `fleet trial`. */
export class FleetTrialUnknownError extends Error {
  override name = "FleetTrialUnknownError";
}
