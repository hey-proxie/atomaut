/**
 * Reads that may fail: `ask` turns a throw into null, so the table keeps the readings that did succeed.
 */
import type { ReadAttempt } from "./read-or-null.types.ts";

/**
 * Runs `read`, and returns its value, or null when it throws.
 * @param read the read to try
 */
export const ask = <T>(read: ReadAttempt<T>): T | null => {
  try {
    return read();
  } catch {
    return null;
  }
};
