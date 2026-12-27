// @ts-check
/** module: `check_in`'s line for the After-merge checks a person parked (HEY-493), so they are not forgotten. PURE. */
import type { AfterMergeCheck } from "../../ticket-mode/queue-view/board-view.types.ts";

/** The line for the parked checks among `checks`, or nothing when there are none or the board sends no list. */
export function parkedPart(checks: readonly AfterMergeCheck[] = []): string[] {
  const parked = checks.filter((check) => check.parked !== undefined).map(({ id, parked: park }) => ({ id, until: park!.until })).toSorted((a, b) => a.until.localeCompare(b.until));
  return parked.length === 0 ? [] : [`Parked person checks: ${parked.length}, next back in Needs you on ${parked[0].until} (${parked[0].id})`];
}
