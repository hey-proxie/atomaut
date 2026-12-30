/** The row a worker's name stands for, and how that row is written. */
import type { ClaimedRow, TrackerRef } from "../agents/worker-stop-hook.types.ts";

/**
 * The row as `worker:state blocked <row>` and the ledger spell it: `853` for the first tracker's, `agent-org#853` for another's.
 * @param key the tracker's key, empty for the first tracker
 * @param row the row's number
 */
export const rowWord = (key: string, row: number): string => (key === "" ? String(row) : `${key}#${row}`);

/**
 * PURE. The tracker key and row a worker's NAME stands for: `worker-<n>` for the first tracker's row (key `""`) and `worker-<key>-<n>` for a declared tracker's,
 * the grammar `row-claim`'s `claimNames` writes. A key that ends in `-<digits>` cannot be one (a name must parse one way) and an undeclared key names no row.
 * @param session the worker's session name
 * @param trackers the declared trackers
 */
export function claimedRowOf(session: string, trackers: readonly TrackerRef[]): ClaimedRow | null {
  const found = /^worker-(?:([a-z0-9-]+)-)?([1-9][0-9]*)$/.exec(session);
  if (found === null) return null;
  const key = found[1] ?? "";
  if (key !== "" && /-[0-9]+$/.test(key)) return null;
  const tracker = trackers.find((candidate) => candidate.key === key);
  return tracker === undefined ? null : { key, row: Number(found[2]), repo: tracker.repo };
}
