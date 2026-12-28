import type { WithoutKeys } from "./without-keys.types.ts";

/** A shallow copy of `record` without `keys`. The caller's object is not changed. PURE. */
export function withoutKeys<T extends object, K extends keyof T>(record: T, ...keys: K[]): WithoutKeys<T, K> {
  const copy: Partial<T> = { ...record };
  for (const key of keys) Reflect.deleteProperty(copy, key);
  return copy as WithoutKeys<T, K>;
}
