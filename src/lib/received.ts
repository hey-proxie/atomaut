/**
 * An answer from a program one version apart, read the one way this one holds it. Such an answer says "nothing" with `null` or by leaving the key out, so whoever receives it turns one into the other here, once,
 * and no reader has to. PURE.
 */
import type { UnreadableReasons } from "./received.types.ts";

/**
 * `received` without those of `keys` that hold `null`.
 * @param received the answer as it came
 * @param keys the keys a left-out field and `null` mean the same for
 */
export function withoutNulls<T extends object>(received: T, keys: readonly (keyof T)[]): T {
  const named = new Set<PropertyKey>(keys);
  return Object.fromEntries(Object.entries(received).filter(([key, value]) => value !== null || !named.has(key))) as T;
}

/**
 * `answered` without the fields it gives as `null`, so that what comes after has one way to say a field is not there. It reads the first level only, and what is no object is answered as it is.
 * @param answered an answer from outside, as it was parsed
 */
export const presentFields = <Answer>(answered: unknown): Answer =>
  (typeof answered === "object" && answered !== null ? Object.fromEntries(Object.entries(answered).filter(([, value]) => value !== null)) : answered) as Answer;

/**
 * `received` with each `null` of the keys of `reasons` named as the read that failed, a key left out staying left out.
 * @param received the answer as it came
 * @param reasons what could not be read, by key
 */
export function namingUnreadable<T extends object>(received: T, reasons: UnreadableReasons<T>): T {
  const named = Object.entries(reasons).filter(([key]) => received[key as keyof T] === null);
  return { ...received, ...Object.fromEntries(named.map(([key, unreadable]) => [key, { unreadable }])) };
}
