/**
 * The own-pull-request lines the tick said of a closed row's claim, as the orders that say them: a release, and the interrupt that rides it for a worker caught
 * mid-turn. The lines are kept in their own file beside the stall memory, so a stand that ends is said again if it comes back.
 */
import { REPO_CHECKOUT } from "../reads.ts";
import { familyNumber } from "../../pulls/arm-pr.ts";
import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { closedClaimOrders, writeJsonObject } from "../../claims/claim-stall.ts";

/**
 * #3535: A CLOSED ROW'S CLAIM, as orders -- the release, and for a `worker-<n>` caught mid-turn the interrupt that rides it. The read was made by the gate's
 * follow-ups wave (`closedClaimsWhenWorkerListed`), with herdr's listing it was decided from, so this makes NO call: `null` is "not asked" (herdr listed no
 * per-row instance) and yields nothing, and `{ rows: null }` is said as unread by `closedClaimOrders`, never read as "no closed claim".
 * The per-row instance is `worker-<n>`, the roster's own family (`familyNumber`): a standing seat is released and never interrupted by this cause. The own-pull-request line is said once per stand, in its own file beside the stall memory: without a `stateDir` there is no memory, so it is said each time asked. An entry this tick did not say is dropped, so a stand that ends is said again if it comes back.
 * @param closed the closed rows the tick read, with the herdr listing they were read with, `null` when not asked
 * @param options the reads and the names the orders are made with, each defaulted
 * @param options.repo the home repository's checkout
 * @param options.isInstance whether a session is a per-row instance
 * @param options.log where the lines go
 * @param options.trackerRepo the tracker's `owner/repo`
 * @param options.stateDir the directory the lines memory is kept in, when there is one
 * @param options.read reads the lines memory
 * @param options.write writes the lines memory
 */
export function closedClaimsNow(closed: { rows: import("../../claims/claim-stall.types.ts").ClosedClaimedRow[] | null; agents: { label: string; status: string; }[] | null; } | null, { repo = REPO_CHECKOUT, isInstance = (session) => familyNumber(session) !== null,
  log = (line) => process.stderr.write(line), trackerRepo, stateDir, read = (path) => readJsonObject(path), write = (path, lines) => writeJsonObject(path, lines) }: { repo?: string; isInstance?: (session: string) => boolean; log?: (line: string) => void; trackerRepo?: string;
  stateDir?: string; read?: (path: string) => ClosedLines; write?: (path: string, lines: ClosedLines) => void; } = {}): import("../../claims/claim-stall.types.ts").StallOrder[] {
  if (closed === null) return [];
  if (stateDir === undefined || closed.rows === null) return closedClaimOrders({ ...closed, repo, isInstance, log, trackerRepo }).orders;
  const path = `${stateDir}/${CLOSED_CLAIM_LINES_FILE}`;
  const before = read(path);
  const { orders, stands } = closedClaimOrders({ ...closed, repo, isInstance, log, trackerRepo, said: before });
  const after = linesAfter(before, stands, trackerRepo);
  if (JSON.stringify(after) !== JSON.stringify(before)) write(path, after);
  return orders;
}

/** #1463: the own-pull-request lines the last tick said, one stand per row (`closedClaimsNow`). */
export const CLOSED_CLAIM_LINES_FILE = "closed-claim-lines.json";
/** #1463: `tracker#row` -> the stand (`session#pull request`) its line was said for. */
type ClosedLines = Record<string, string>;

function linesAfter(before: ClosedLines, stands: ClosedLines, trackerRepo: string | undefined): ClosedLines {
  const prefix = `${trackerRepo ?? ""}#`;
  const kept = Object.fromEntries(Object.entries(before).filter(([key]) => !key.startsWith(prefix)));
  return { ...kept, ...stands };
}
