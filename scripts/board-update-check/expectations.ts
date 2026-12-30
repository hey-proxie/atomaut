/**
 * The check's expectations: each is printed as PASS or FAIL, and the first that fails stops the run.
 */

import type { Holds } from "./expectations.types.ts";

export const checks: string[] = [];

export function expectThat<T>(label: string, got: T, isMet: Holds<T>): void {
  const isOk = isMet(got);
  checks.push(`${isOk ? "PASS" : "FAIL"}: ${label}${isOk ? "" : ` (got ${JSON.stringify(got)})`}`);
  process.stdout.write(`${checks.at(-1)}\n`);
  if (!isOk) throw new Error(`${label}: got ${JSON.stringify(got)}`);
}
