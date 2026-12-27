

/**
 * Whether the seat is a worker's, by its label.
 * @param label the seat's label, as the roster names it
 */
export const isWorkerSession = (label: string): boolean => label.startsWith("worker-");

/**
 * agent-org#1412: THE LIMIT MENU, the screen Claude Code draws in place of a prompt when the allowance is spent. Its two options, as the row quotes them:
 * `1. Stop and wait for limit to reset` and `3. Switch to usage credits`. Both must be on the screen, so a session that merely quotes one of them is not on it.
 * A pane that could not be read shows no menu.
 * @param pane the screen text, or null when it could not be read
 * @returns whether the screen shows the limit menu
 */
export function isLimitMenu(pane: string | null): boolean {
  return pane !== null && /stop and wait for limit to reset/i.test(pane) && /switch to usage credits/i.test(pane);
}
