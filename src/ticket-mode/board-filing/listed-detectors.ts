// @ts-check
/**
 * The detector items `needs_attention` lists that a person can dismiss before the board files them (HEY-327). The filing routes take each by its id beside the held filings (`route.ts`): an item is a held filing only once a guard rail has
 * stopped its ticket, and a person who knows it needs nothing should not have to wait for that.
 */
import { loadSignals } from "../board-signals/store.ts";
import { candidatesOf, titleOf } from "./detectors.ts";
import type { HeldEntry } from "./held.ts";
import { type FilingLedger, isFiled } from "./ledger.ts";
import type { FilingMarks } from "./marks.ts";

/** What says which detector items are settled: the person's marks, the filing ledger and the time (ms). */
export type Settled = Readonly<{ marks: FilingMarks; ledger: FilingLedger; now: number }>;

/**
 * The listed detector items of the board in `stateDir` that are not settled, each as a held filing of its own. A file that cannot be read THROWS.
 * @param stateDir the board's state directory
 * @param settled the marks, the ledger and the time
 */
export function listedDetectors(stateDir: string, settled: Settled): HeldEntry[] {
  return candidatesOf(loadSignals(stateDir)).filter(({ id }) => settledWords(settled, id) === null)
    .map((item): HeldEntry => ({ id: item.id, title: titleOf(item), runKey: null, why: "cap", escalation: null, since: item.since }));
}

/**
 * Why no dismissal can change what becomes of the filing `id`, or null when one can: it is dismissed, merged into another, or filed. PURE.
 * @param settled the marks, the ledger and the time
 * @param settled.marks what the person decided
 * @param settled.ledger what the board filed
 * @param settled.now the time (ms)
 * @param id a filing's id
 */
export function settledWords({ marks, ledger, now }: Settled, id: string): string | null {
  if (id in marks.dismissed) return "is dismissed already: filings with state dismissed lists it";
  if (id in marks.merged) return `is merged into ${marks.merged[id]} already`;
  return isFiled(ledger, id, now) ? `is filed already, as ${ledger.filed[id].key}` : null;
}
