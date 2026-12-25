/**
 * The sweep that keeps the CI ledger (HEY-26): every `FEEDBACK_MS`, each settled run the board holds is folded into `ci-days.json`.
 *
 * IT READS `Queue.ciSpend` AND CHANGES NOTHING OF IT. A ticket that left the queue is cut from there only after many newer ones, and the sweep runs every few minutes, so its runs are folded in long before.
 */
import { attempt, messageOf } from "../../lib/attempt.ts";
import { log } from "../pool/pool-state.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyLedger, loadLedger, recordSettled, saveLedger } from "./ledger.ts";
import type { CiLedger } from "./ledger.types.ts";
import { runsOf } from "./store.ts";

/** What the sweep acts on: the ledger's file, the queue as it now is, the clock, and the log. */
export type CiLedgerDeps = Readonly<{ path: string; queue: () => Queue; now: () => number; say?: (line: string) => void }>;

/**
 * One sweep of the ledger over `deps`, as `serve` schedules it. A file that cannot be read is left as it is, and said once for each reason.
 */
export function ciLedgerSweep(deps: CiLedgerDeps): () => void {
  const { path, say = log } = deps;
  let said: string | null = null;
  return () => {
    const read = attempt(() => loadLedger(path));
    const why = read.ok ? null : messageOf(read.error);
    if (why !== null && why !== said) say(`the CI ledger cannot be read, so no run is counted until it can: ${why}`);
    said = why;
    if (read.ok) fold(deps, read.value);
  };
}

/** Add the settled runs the `queue` holds to the ledger `held` in the file at `path`, dating by `now`. The file is written when a run is added, and once when there is none yet (`held` is null), which records the day the ledger began. */
function fold({ path, queue, now }: CiLedgerDeps, held: CiLedger | null): void {
  const stored = queue();
  const runs = Object.keys(stored.ciSpend ?? {}).flatMap((key) => runsOf(stored, key));
  const next = recordSettled(held ?? emptyLedger(now()), runs, now());
  if (next !== held) saveLedger(path, next);
}
