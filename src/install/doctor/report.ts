// @ts-check
/**
 * THE ROWS AS TEXT.
 */

import type { Check } from "./rows/check-row.types.ts";

/**
 * A row as the report prints it: `ok`, `WARN` or `FAIL`, its name and detail, and a failing row's fix on the line below.
 * @param row the check's own line
 * @param row.name the check's name
 * @param row.ok whether the check passed
 * @param row.detail what the check found
 * @param row.fix how to fix it, when it has one
 * @param row.warning whether the row is a warning rather than a failure
 */
const rowText = ({ name, ok: passed, detail, fix, warning }: Check): string => {
  if (warning === true) return `WARN  ${name}: ${detail}\n      fix: ${fix}`;
  return passed ? `ok    ${name}: ${detail}` : `FAIL  ${name}: ${detail}\n      fix: ${fix}`;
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
