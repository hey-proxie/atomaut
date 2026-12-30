// @ts-check
/**
 * What the merged pull requests of a queued run's blockers declared of their blockers' tickets, recorded once for each (A11-206).
 */

import { attemptAsync } from "../../../lib/attempt.ts";
import type { MergedDescription } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import { DEFAULT_KEYWORDS } from "../../../plugins/contracts/tracker-records.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, update } from "../../pool/pool-state.ts";
import type { PassReader } from "../../pool-tracker/merged-description.types.ts";
import { declaredByBlockerPull } from "../../queue/merge/queue-declarations.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordBlockerDeclared } from "../../queue/ticket-reads/queue-ticket-text.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import type { DeclarationRequest, UndeclaredPull } from "./blocker-declarations.types.ts";

/**
 * Record what each merged pull request of a queued run's blockers declared of its blocker's ticket (A11-206), once for each: a blocker whose pull request said `Partial:` has more to come, so the run waits for it
 * (`board-view/pull-status-and-notes/`). A pull request the code host cannot read (`null`, or a refusal) records nothing, so the run keeps waiting and the next refresh asks again. A code host that reads no bodies
 * (`read` is null) cannot say, so every merged pull request records `none`, and the run follows A11-154's rule on the pull requests' states alone.
 * @param context the pool's context
 * @param entry the queued run
 * @param read the reader of merged pull requests for this pass, or null when the code host reads none
 */
export async function recordDeclarations(context: PoolContext, entry: Entry, read: PassReader<MergedDescription> | null): Promise<void> {
  const due = undeclared(entry);
  if (read === null) recordUnreadable(context, entry, due);
  else for (const pull of due) await recordDeclaration({ context, entry, pull, read });
}

/**
 * The merged pull requests of a run's blockers whose declaration it has not recorded yet, each with its address, its blocker's key and how many pull requests that blocker links. PURE.
 * @param entry the queued run
 */
function undeclared(entry: Entry): UndeclaredPull[] {
  const merged = (entry.blockers ?? []).flatMap(({ key, pulls }) => Object.entries(pulls).filter(([, state]) => state === "merged").map(([url]) => ({ url, blocker: key, pullCount: Object.keys(pulls).length })));
  return merged.filter(({ url }) => entry.blockersDeclared?.[url] === undefined);
}

/**
 * Record `none` for each of `due`, and say once that this code host reads no body, which is why.
 * @param context the pool's context
 * @param entry the queued run
 * @param due the merged pull requests whose declaration is not recorded
 */
function recordUnreadable(context: PoolContext, entry: Entry, due: readonly UndeclaredPull[]): void {
  if (due.length === 0) return;
  log(`${entry.ticket.key}: this code host cannot read a pull request's body, so ${[...new Set(due.map(({ blocker }) => blocker))].join(", ")}'s merged pull requests count as complete`);
  for (const { url } of due) update(context, (queue) => recordBlockerDeclared(queue, entry.ticket.key, { url, declared: { kind: "none" } }));
}

/**
 * Record what one merged pull request of a blocker declared, read through `read`. A refusal is said, and asked again on the next refresh.
 * @param where the run and the merged pull request
 * @param where.context the pool's context
 * @param where.entry the queued run
 * @param where.pull the merged pull request whose declaration is due
 * @param where.read the reader of merged pull requests for this pass
 */
async function recordDeclaration({ context, entry, pull, read }: DeclarationRequest): Promise<void> {
  const { url, blocker, pullCount } = pull;
  const recorded = await attemptAsync(async () => {
    const found = await read(url);
    if (found === null) return;
    const declared = declaredByBlockerPull(found.body, blocker, { pullCount, keywords: context.source.keywords ?? DEFAULT_KEYWORDS });
    update(context, (queue) => recordBlockerDeclared(queue, entry.ticket.key, { url, declared }));
    readAnswered(context, `declared ${url}`);
  });
  if (!recorded.ok) readMissed(context, { key: `declared ${url}`, service: "github", words: `${entry.ticket.key}: what ${blocker}'s pull request declared could not be read, and is asked again at the next refresh: ${messageOf(recorded.error)}`, undone: "what merged pull requests declared is not recorded" });
}
