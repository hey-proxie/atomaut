/**
 * The refusal of a run that the limit cannot be applied to.
 */

/** Refused before anything runs, and the message names what is missing: this is the error a caller prints and exits on. */
export class SuiteSlotRefusalError extends Error {
  override name = "SuiteSlotRefusalError";
}
