/**
 * Reads that may fail: `ask` turns a throw into null, so the table keeps the readings that did succeed.
 */

/**
 * Runs `fn`, and returns its value, or null when it throws.
 * @param fn the read to try
 */
export const ask = <T>(fn: () => T): T | null => {
  try {
    return fn();
  } catch {
    return null;
  }
};
