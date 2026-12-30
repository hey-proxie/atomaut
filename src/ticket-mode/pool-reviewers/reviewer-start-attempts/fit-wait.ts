// @ts-check
/** Whether a reviewer waits to fit the host. */
import { pullLabel } from "../../board-view/pull-label.ts";
import { parsePull } from "../../board-view/pull-url.ts";
import { waitKept } from "../../host-pressure/pool-fit.ts";
import type { Wait } from "../../host-pressure/pool-fit.types.ts";
import { ticketRunKeys } from "../../host-pressure/run-keys.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";

/** Why the reviewer of `url` at `head` on the board of `context` waits to fit the host, said once for a head, or null when it starts (HEY-143). */
export function reviewerWait(context: PoolContext, url: string, head: string): Wait | null {
  const wait = waitKept(context, reviewLabel(url), { role: "reviewer", keys: reviewerKeys(context, url) });
  const said = `${url}@${head}`;
  if (wait === null || context.fit.said.has(said)) return wait;
  context.fit.said.add(said);
  log(`${url}: its reviewer at ${head.slice(0, 8)} ${wait.wait}`);
  return wait;
}

/** The keys the peaks of a reviewer of `url` on the board of `context` are kept under (HEY-143): its ticket's kind when a run holds the pull request, else its repository's. */
export function reviewerKeys(context: PoolContext, url: string): string[] {
  const held = heldBy(context, url);
  if (held !== undefined) return ticketRunKeys("reviewer", held, Object.keys(context.settings.clones));
  return [`run:reviewer:${parsePull(url)?.repo ?? "unknown"}`];
}

/** What the wait of a reviewer of `url` is kept under. PURE. */
export const reviewLabel = (url: string): string => `a review of ${pullLabel(url)}`;
