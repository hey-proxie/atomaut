// @ts-check
/** What the refusals to start a reviewer say on the run's card. */
import { pullLabel } from "../../board-view/pull-label.ts";
import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordReviewerRefusal } from "../../queue/review/queue-reviewer-refusal.ts";
import { askingRefusalOf, refusedPulls } from "./standing-refusal.ts";

/** How many refusals in a row, for the same reason, ask a person (A11-241): the first is said on the pull request's own line, the second is Needs you. */
const REFUSED_TWICE = 2;

/**
 * Brings the card of every run with a refused start into line, so a refusal asks a person when its time has come and not at the next look (HEY-706).
 * @param context the pool
 */
export function showStandingRefusals(context: PoolContext): void {
  for (const url of refusedPulls(context)) showStartRefusals(context, url);
}

/**
 * Puts what the refusals of its reviewers say of the run that holds `url` on its card, or takes it off once none asks a person. A pull request no run holds has no card: `atomaut doctor` is where it is read. Writes the queue only when the card changes. It runs on every look, so a run that was not finished when its refusal came or went is brought into line once it is.
 * @param context the pool
 * @param url the pull request's address
 */
export function showStartRefusals(context: PoolContext, url: string): void {
  const held = heldBy(context, url);
  if (held === undefined) return;
  const next = recordReviewerRefusal(context.store.get(), held.ticket.key, { note: refusalNoteOf(context, held), now: context.now() });
  if (next !== context.store.get()) context.store.set(next);
}

/**
 * What the refusals of a run's reviewers say (A11-241): each of its pull requests whose reviewer herdr has refused to start {@link REFUSED_TWICE} times for the same reason, as `<pull request>: <herdr's reason>`, else one
 * whose refusal has stood long enough to ask a person ({@link askingRefusalOf}, HEY-706), joined; null while none does.
 * @param context the pool
 * @param entry the run whose pull requests' refusals are said
 */
function refusalNoteOf(context: PoolContext, entry: Entry): string | null {
  const lines = pullsOf(entry).flatMap(({ url }) => reasonsOf(context, url).map((reason) => `${pullLabel(url)}: ${reason}`));
  return lines.length > 0 ? lines.join("; ") : null;
}

/** Why the reviewer of `url` asks a person of the pool `context`: herdr's reasons refused twice, else the refusal that has stood long enough. */
function reasonsOf(context: PoolContext, url: string): string[] {
  const herdr = [...context.reviewerMemory.refusals].filter(([key, { count }]) => key.startsWith(`${url}@`) && count >= REFUSED_TWICE).map(([, { reason }]) => reason);
  if (herdr.length > 0) return herdr;
  const standing = askingRefusalOf(context, url);
  return standing === null ? [] : [standing];
}
