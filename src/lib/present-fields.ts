/**
 * `answered` without the fields it gives as `null`, so that what comes after has one way to say a field is not there. It reads the first level only,
 * and what is no object is answered as it is. A plugin imports only core's types, so GitHub's plugin holds its own (`plugins/github/present-fields.ts`).
 * @param answered an answer of an outside source, as it was parsed
 */
export const presentFields = <Answer>(answered: unknown): Answer =>
  (typeof answered === "object" && answered !== null ? Object.fromEntries(Object.entries(answered).filter(([, value]) => value !== null)) : answered) as Answer;
