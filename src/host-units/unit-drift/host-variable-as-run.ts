/**
 * `ATOMAUT_HOST` as a service manager would set it from a unit's text. A leaf, apart from `unit-host-variable.ts`, so `install/paths.ts` reads a unit without loading anything that reads the project configuration.
 */
import { HOST_FILE_ENV as HOST_ENV } from "../../ticket-mode/jobserver/ticket-state-directory.ts";

/**
 * The value `ATOMAUT_HOST` has when a service manager starts the unit, or `null` when it has none: the unit's own `Environment=` lines
 * and then its drop-ins', IN ORDER, because that is the order systemd applies them. LAST WINS for a repeated variable, and a bare
 * `Environment=` RESETS the list, both systemd's rules and not ours. An EMPTY value is `null` too: `resolveHomeCheckout` reads empty as
 * unset, so a unit that starts the tool with `ATOMAUT_HOST=` starts it the way an unset one does.
 * @param texts the unit file, then each `<unit>.d/*.conf` in name order @returns {string | null}
 */
export function hostVariableAsRun(texts: string[]): string | null {
  let value: string | null = null;
  const lines = texts.flatMap((text) => text.split("\n"));
  for (const line of lines) {
    value = hostVariableAfter(line, value);
  }
  return value;
}

/**
 * The variable after one line of a unit or of a drop-in: a line that is no `Environment=` leaves it was, and a bare `Environment=` resets it.
 * @param line one line of the unit or of a drop-in
 * @param before the value before the line
 */
function hostVariableAfter(line: string, before: string | null): string | null {
  const set = /^\s*Environment=(.*)$/.exec(line);
  if (set === null) return before;
  if (set[1].trim() === "") return null;
  return hostVariableSetBy(set[1], before);
}

/**
 * The variable after the assignments of one `Environment=` line, read in order.
 * @param assignments what one `Environment=` line sets
 * @param before the value before the line
 */
function hostVariableSetBy(assignments: string, before: string | null): string | null {
  let value = before;
  const matches = assignments.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g);
  for (const [, quoted, single, bare] of matches) {
    const assignment = quoted ?? single ?? bare;
    if (assignment.startsWith(`${HOST_ENV}=`)) value = assignment.slice(HOST_ENV.length + 1) || null;
  }
  return value;
}
