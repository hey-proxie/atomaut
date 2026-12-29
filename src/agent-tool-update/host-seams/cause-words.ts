/** A thrown failure as one short line of words. */
import type { StderrCause } from "./cause-words.types.ts";

export const describe = (cause: unknown): string => String((cause as Error)?.message ?? cause).split("\n", 1)[0].slice(0, 160);

export const causeOf = (cause: unknown): string => {
  const { stderr = "" } = cause as StderrCause;
  return String(stderr).trim().split("\n", 1)[0] || describe(cause);
};
