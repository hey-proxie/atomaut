/**
 * What a tick says about an error it could not act on: the `gh` stderr when there is one, else the error's own message.
 */

/** @param err @returns {string} what `gh` said, else the error's own message */
export function whatGhSaid(err: unknown): string {
  return String((err as any)?.stderr ?? "").trim() || String((err as any)?.message ?? err);
}
