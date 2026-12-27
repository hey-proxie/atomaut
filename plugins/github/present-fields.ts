/**
 * `answered` without the fields it gives as `null`, so that what comes after has one way to say a field is not there. It reads the first level only,
 * and what is no object is answered as it is. Core's `src/lib/present-fields.ts` is the same, and a plugin imports only core's types.
 * @param answered an answer of GitHub's, as it was parsed
 */
export const presentFields = <Answer>(answered: unknown): Answer =>
  (typeof answered === "object" && answered !== null ? Object.fromEntries(Object.entries(answered).filter(([, value]) => value !== null)) : answered) as Answer;
