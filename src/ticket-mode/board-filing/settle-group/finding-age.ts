// @ts-check
/** The line a finding's ticket opens with when the finding is old (HEY-609), so whoever plans it checks first that it still happens. PURE. */
import { DEFAULT_STALE_DAYS } from "../../settings/setting-defaults.ts";
import type { Filing } from "../pending.types.ts";
import type { AsOf, Dated } from "./finding-age.types.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `filing`, its description opened with the finding's age when it is older than `staleDays`. A detector's item gets none: its detector has just named it again.
 * @param filing what is about to be written as a ticket
 * @param finding the filing that stands for the ticket
 * @param when the time now (ms), and the age in days past which the line is written
 */
export function withAge(filing: Filing, finding: Dated, when: AsOf): Filing {
  const { kind, since } = finding;
  const age = when.now - since;
  if (kind !== "finding" || age <= (when.staleDays ?? DEFAULT_STALE_DAYS) * DAY_MS) return filing;
  const days = Math.floor(age / DAY_MS);
  const line = `Found ${days} day${days === 1 ? "" : "s"} ago, on ${new Date(since).toISOString().slice(0, 10)}: check first that it still happens.`;
  return { ...filing, description: `${line}\n\n${filing.description}` };
}
