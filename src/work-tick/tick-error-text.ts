/**
 * What a tick says about an error it could not act on: the `gh` stderr when there is one, else the error's own message.
 */

/** @param error @returns {string} what `gh` said, else the error's own message */
export function whatGhSaid(error: unknown): string {
  return String((error as any)?.stderr ?? "").trim() || String((error as any)?.message ?? error);
}
