// @ts-check
import type { Deferred } from "./deferred.types.ts";

/** A promise and the call that resolves it. */
export function deferred<T = void>(): Deferred<T> {
  const { promise, resolve } = Promise.withResolvers<T>();
  return { promise, resolve };
}
