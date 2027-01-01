// @ts-check
/**
 * THE ROWS AS TEXT.
 */

import type { Check } from "./rows/check-row.types.ts";

/** A row's verdict in one word: `WARN` when it is a `warning`, else by whether it is `ok`. PURE. */
export const verdictOf = ({ ok, warning }: Pick<Check, "ok" | "warning">): "ok" | "WARN" | "FAIL" => {
  if (warning === true) return "WARN";
  return ok ? "ok" : "FAIL";
};

/**
 * A row as the report prints it: `ok`, `WARN` or `FAIL`, its name and detail, and a failing row's fix on the line below.
 * @param check the check's own line
 */
const rowText = (check: Check): string => {
  const { name, detail, fix } = check;
  const verdict = verdictOf(check);
  const line = `${verdict.padEnd("FAIL  ".length)}${name}: ${detail}`;
  return verdict === "ok" ? line : `${line}\n      fix: ${fix}`;
};

/**
 * The report's text. A row with a `section` is printed under that section's header, indented, the header once for the rows that follow each other: the plugins are sections,
 * and the machine's checks stand outside them.
 * @param checks the rows to print, in order
 */
export function report(checks: readonly Check[]): string {
  const lines: string[] = [];
  for (const [index, check] of checks.entries()) {
    if (check.section !== checks[index - 1]?.section && check.section !== undefined) lines.push(check.section);
    lines.push(...rowText(check).split("\n").map((line) => (check.section === undefined ? line : `  ${line}`)));
  }
  return lines.join("\n");
}
