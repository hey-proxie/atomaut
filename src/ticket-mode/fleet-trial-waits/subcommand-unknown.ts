// @ts-check
/** The client that knows `trial` and is too old for `trial notices` (HEY-673). */

/** The client knows `trial` but not `notices`: its usage line of `fleet trial` does not name it. */
export class FleetTrialSubcommandUnknownError extends Error {
  override name = "FleetTrialSubcommandUnknownError";
}
