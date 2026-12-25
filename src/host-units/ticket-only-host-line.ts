// @ts-check
/**
 * What a ticket-only host's run of `host:check` says (HEY-150). A leaf of its own, so the test of the line imports nothing of the host's checks.
 */

/**
 * What a ticket-only host's run with `args` says, in the form of its mode: the install's `host install: nothing installed`, `--json`'s report with `asked: false` and the `why` (the update's history reads it),
 * and the check's `host check: nothing checked`. `--json` is read first, as on any host. Each ends in a newline. PURE.
 * @param commandArguments the arguments of the run
 * @param why why a ticket-only host runs none of it
 */
export function ticketOnlyHostLine(commandArguments: readonly string[], why: string): string {
  if (commandArguments.includes("--json")) return `${JSON.stringify({ asked: false, why, findings: [], notes: [] })}\n`;
  if (commandArguments.includes("--install")) return `host install: nothing installed, ${why}\n`;
  return `host check: nothing checked, ${why}\n`;
}
