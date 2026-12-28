/** A failed fetch, its message rid of the secret. It keeps no cause: the cause could hold the secret. */
export class RedactedFetchError extends Error {
  override name = "RedactedFetchError";
}
