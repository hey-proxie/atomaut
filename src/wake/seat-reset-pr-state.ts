/**
 * Split out of `src/wake/seat-reset.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: JUDGMENT_TTL_MS, pullRequestState. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { rows } from "../plugins/rows.ts";
import { defaultGh } from "./exit-and-limits.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";

/**
 * `open`, `closed` (merged pulls are closed too) or `null` for anything GitHub would not say -- REST, so the
 * per-tick lookup spends the CORE pool and not the GRAPHQL one the gate already leans on. A pull request of another
 * repository is asked of THAT repository (`key`), and a key the declaration does not list is unreadable, not the primary's.
 */
export function pullRequestState(pr: number, key: string = ""): string | null {
  try {
    const repo = codeRepositoryOf(key);
    if (repo === null) return null;
    return rows().pullStateWordOf({ repo, number: pr, run: defaultGh });
  } catch {
    return null;
  }
}

/**
 * How long a JUDGMENT cause's answer stands before the question may be asked again.
 *
 * THIS REPLACES "NEVER", AND THE MEASUREMENT IS WHY (2026-09-18, four hours after #1699 shipped it).
 * Six agents sat idle with 22 promotable backlog rows behind an EMPTY Ready queue, because
 * `product-manager/ready-queue-empty/22` had last been delivered at 08:52 and a judgment cause that
 * never expires is a cause that never fires again. The queue then drained, refilled and drained -- three
 * different situations -- while the key stayed byte-identical, because its discriminator is the BACKLOG
 * depth and that barely moves. #1699's claim was that "the causeKey carries the state, so an unchanged
 * key is an unchanged question". For `lane-backlog-unpromoted` that is true. For `ready-queue-empty` it
 * is FALSE: the key carries what is behind the shelf, not what is on it.
 *
 * DURABLE IS NOT ETERNAL, and that is the whole correction. A judgment made about a queue at 08:52 is
 * not evidence about the same queue at 13:00; it is evidence about a morning that has since turned over.
 * So the answer still stands -- for a window long enough that nobody is re-asked while their conclusion
 * is fresh -- and then the question is live again.
 *
 * TWO HOURS, from #1699's own measurement rather than from taste. `orchestrator`'s six futile turns
 * about #1564 spanned exactly two hours at the twenty-minute expiry; one re-ask in that span instead of
 * six keeps all but a sixth of what #1699 bought, and the cost of being wrong is now a two-hour idle
 * window rather than a permanent one. The failure this replaces had no upper bound at all.
 */
export const JUDGMENT_TTL_MS = 2 * 60 * 60 * 1000;
