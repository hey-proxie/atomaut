/**
 * module: how long the board keeps what is only history (HEY-274) -- each kind, who reads it, and when it goes
 *
 * | What | Read by | Kept |
 * | --- | --- | --- |
 * | the jobs of a ticket's workflow runs | the budget (`ci-spend/watch.ts`), the closing read and the reads for a day after it, the CI ledger (`ci-spend/ledger.ts`) | until all three are done, then one total for the ticket (`ci-spend/total.ts`) |
 * | the texts a run was briefed and planned with (`briefedAgainst`, `plannerRead`, `plannedAgainst`) | the watch for changed Decisions and descriptions (`pool-decisions-change.ts`, `pool-ticket-text.ts`), the checked-run sweep, the next round's brief | {@link TEXTS_KEPT_MS} after the run of a settled ticket ended |
 * | the run log | the run's page, the pool (merges, reruns, reroutes), the retro, the After-merge checks | the caps of `queue/run-log.ts` (ADR 0013) |
 * | a finished run, with its ticket's text | its page, the auto-answerer, which reads the Decisions of every ticket on the board (`auto-answer.ts`) | until a person takes it off the board |
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isDoneWith, loadLedger } from "../ci-spend/ledger.ts";
import type { CiLedger } from "../ci-spend/ledger.types.ts";
import type { TicketCi } from "../ci-spend/store.types.ts";
import { withTotal } from "../ci-spend/total.ts";
import { ciSinceOf } from "../ci-spend/view.ts";
import { isCiReadOver } from "../ci-spend/watch.ts";
import type { QueueStore } from "../pool/pool-context.types.ts";
import { SETTLED, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";

/** How long the texts of a settled ticket's last run are kept after it ended: a ticket opened again is mostly opened again within days, and its next round then says what changed since. */
export const TEXTS_KEPT_MS = 14 * 24 * 60 * 60_000;

/** The queue the sweep cuts, the file of the CI ledger, and the clock. */
export type HistoryDeps = Readonly<{ store: Pick<QueueStore, "get" | "set">; ledgerPath: string; now: () => number }>;

/** The sweep that cuts what nothing reads any more from the queue of `deps`. While the CI ledger cannot be read or has not begun, every run is kept: what it has not counted is in no other place. */
export function historySweep(deps: HistoryDeps): () => void {
  const { store, ledgerPath, now } = deps;
  return () => {
    const ledger = loadLedger(ledgerPath);
    if (ledger !== null) store.set(withoutOldHistory(store.get(), ledger, now()));
  };
}

/** `queue` at `now` without the history that nothing reads any more, `ledger` being the CI ledger as it stands. PURE. */
export function withoutOldHistory(queue: Queue, ledger: CiLedger, now: number): Queue {
  const { ciSpend } = queue;
  const entries = queue.entries.map((entry) => (areTextsOver(entry, now) ? withoutKeys(entry, "briefedAgainst", "plannerRead", "plannedAgainst") : entry));
  if (ciSpend === undefined) return { ...queue, entries };
  const byKey = new Map(queue.entries.map((entry) => [entry.ticket.key, entry]));
  const cut = (key: string, record: TicketCi): TicketCi => {
    const entry = byKey.get(key);
    if (!isCiReadOver(entry, record, now)) return record;
    return withTotal(record, entry === undefined ? now : Math.min(ciSinceOf(entry), now), (run) => isDoneWith(ledger, run, now));
  };
  return { ...queue, entries, ciSpend: Object.fromEntries(Object.entries(ciSpend).map(([key, record]) => [key, cut(key, record)])) };
}

/** Whether the run of `entry` is over for good and long enough ago at `now`: finished, its ticket settled, no pull request of it open. PURE. */
const areTextsOver = (entry: Entry, now: number): boolean =>
  entry.phase === "finished" && SETTLED.has(entry.trackerState ?? "") && openPulls(entry).length === 0 && now - (entry.finishedAt ?? now) >= TEXTS_KEPT_MS;
