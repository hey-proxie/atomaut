// @ts-check
/**
 * THE ROWS AS TEXT.
 */

import type { Check } from "./check-row.ts";

/** A row as the report prints it: `ok`, `WARN` or `FAIL`, its name and detail, and a failing row's fix on the line below. */
const rowText = ({ name, ok: passed, detail, fix, warning }: Check): string => {
  if (warning === true) return `WARN  ${name}: ${detail}\n      fix: ${fix}`;
  return passed ? `ok    ${name}: ${detail}` : `FAIL  ${name}: ${detail}\n      fix: ${fix}`;
};

/**
 * The report's text. A row with a `section` is printed under that section's header, indented, the header once for the rows that follow each other (A11-163): the plugins are sections,
 * and the machine's checks stand outside them.
 */
export function report(checks: readonly Check[]): string {
  const lines: string[] = [];
  for (const [index, check] of checks.entries()) {
    if (check.section !== checks[index - 1]?.section && check.section !== undefined) lines.push(check.section);
    lines.push(...rowText(check).split("\n").map((line) => (check.section === undefined ? line : `  ${line}`)));
  }
  return lines.join("\n");
}
