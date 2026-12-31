/**
 * The error a spec block throws when its text is outside the grammar the spec reader reads.
 */
export class SpecUnreadableError extends Error {
  override name = "SpecUnreadableError";
}
