// @ts-check
/** How many findings wait (HEY-674), counted one by one and not in groups. PURE. */
import type { HeldEntry } from "../held/held.types.ts";
import type { HeldCounts } from "./into-ticket.types.ts";

/**
 * The counts of the workers' findings and writer requests among `held`. The board's own detector items are not findings.
 * @param held the filings that wait
 */
export function heldCounts(held: readonly HeldEntry[]): HeldCounts {
  const findings = held.filter(({ runKey }) => runKey !== null);
  const serious = findings.filter(({ severity }) => severity === "silent-failure" || severity === "defect");
  const since = serious.flatMap((each) => each.since ?? []);
  return { findings: findings.length, serious: serious.length, seriousSince: since.length === 0 ? null : Math.min(...since) };
}
