/**
 * The field `key` of what `record` resolves to, so a call's answer is read without a member access on an await.
 * @param record the promise of the record
 * @param key the field to read
 */
export async function fieldOf<T, K extends keyof T>(record: Promise<T>, key: K): Promise<T[K]> {
  const plain = await record;
  return plain[key];
}
