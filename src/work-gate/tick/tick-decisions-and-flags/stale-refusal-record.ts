/**
 * The stale-refusal record (agent-org#489): a changes-requested review posted at an older head than the pull request now has orders no one,
 * and the gate says so on the pull request once, so a refusal nobody was told of is never one nobody is ordered about.
 */
import { REVIEW_STATE, reviewStateOf } from "../../pr-state.ts";
import { patchUnchangedSince, refusalCommitOf, reviewBlocked } from "../../causes/pr-reviews.ts";
import { githubTicketAdapter, TRACKER } from "../../../ticket-port/github-adapter.ts";
import type { TicketPort } from "../../../ticket-port/port.types.ts";
import { defaultRun, repoNow } from "../../reads/read-memo-and-exit.ts";

/** agent-org#489: where the switch for `withStaleRefusals` is read; `off` restores the order as it was. */
export const REVIEW_BLOCKED_SWITCH_ENV = "A11IGN_PR_REVIEW_BLOCKED_BY_GATE";

/** What `withStaleRefusals` is given for one repository: the ticket port's one write, the record on the pull request. */
export type StaleRefusalPort = Pick<TicketPort, "postDecision">;

/**
 * The token a record carries, so the next tick's read of the pull request's own comments finds it and says nothing twice.
 * @param oid the commit the refusal was made at
 */
const staleRefusalMarker = (oid: string) => `stale-refusal: ${oid}`;

/**
 * Whether the pull request's own comments already carry the record for this refusal.
 * @param pr the pull request as read, with its comments
 * @param oid the commit the refusal was made at
 */
const staleRefusalRecorded = (pr: any, oid: string): boolean =>
  Array.isArray(pr?.comments) && pr.comments.some((c: any) => String(c?.body ?? "").includes(staleRefusalMarker(oid)));

/**
 * agent-org#489 (Phase 1 of a11ign/a11ign#4505): A REFUSAL POSTED AT AN OLDER HEAD THAN THE PULL REQUEST HAS NOW ORDERS NO ONE, AND THE GATE SAYS SO ON THE PULL REQUEST.
 *
 * The cause's own declaration names this arm as the one only reading settles: `dismiss_stale_reviews` does not clear a `CHANGES_REQUESTED`, so one may stand at a
 * head the author has since replaced (#2049 sat seven hours on one). The reading is a comparison of the review's `commit.oid` with `headRefOid`, data the gate
 * already holds, so the gate does it. What the order asked of the author or the manager (compare, then route) has nothing left to decide:
 *  - the rework is not owed for a head the review never saw (`staleRefusalOf`; an equal patch is the one case it keeps), so the author is not asked for it;
 *  - the fresh look IS owed, and it is the reviewer seat's, which `draft-awaiting-verdict` asks for any green head that carries no verdict at its patch -- the
 *    same cause that already starts `reviewer-<n>` for an AWAITING_REVIEW pull request (#3592). `pr-review-blocked` asking a manager too was a second order for one fact.
 *
 * A REFUSAL AT THE CURRENT HEAD IS UNCHANGED, and is ordered to its labelled owner session directly (`reviewBlockedOrders`'s `ownedBy`) with the manager's set
 * order only for the unowned ones. That routing was already the cause's code; this row adds the comparison in front of it and does not move it.
 *
 * ONE RECORD PER REFUSAL, FOUND IN THE PULL REQUEST'S OWN COMMENTS (the list this tick already read), so a standing stale refusal is said once and not once a tick,
 * and a pull request whose record cannot be posted stays in the order: THE RECORD FIRST, THE STAMP AFTER, so a refusal nobody was told of is never one nobody is
 * ordered about. The stamp (`staleRefusal`) names the commit it was made for.
 *
 * THE SWITCH: `A11IGN_PR_REVIEW_BLOCKED_BY_GATE=off` in the tick's environment returns the pull requests untouched, with no write and no port asked, and the
 * order is today's. The one-line revert in code is the `withStaleRefusals(...)` wrapper in `codeReadings` and in `main`'s `decideArgs`. Live cutover, no shadow phase.
 *
 * @param prs the pull requests as the rest of the tick will read them (`withPatchIds` first: the patch comparison is read off them)
 * @param required the required checks, which `reviewBlocked`'s population is derived from
 * @param opts the port, the environment, the log and the record's clock and scope
 * @param opts.portFor the ticket port of one repository, by `owner/name`: the only way this function reaches a tracker
 * @param opts.env the tick's environment, which holds the `A11IGN_PR_REVIEW_BLOCKED_BY_GATE` switch
 * @param opts.log where a line about the record is said, stderr by default
 * @param opts.now the clock the record's `runId` is made from, injected so a test moves time
 * @param opts.scope the repository the pull requests belong to, `repoNow()` by default
 * @returns `prs` itself when the switch is off or none is stale, else the same list with `staleRefusal` stamped on the ones whose record is on the pull request
 */
export function withStaleRefusals(prs: any[], required: string[] | null, { portFor = (scope: string): StaleRefusalPort => githubTicketAdapter({ run: defaultRun, scope }),
    env = process.env, log = (line: string) => { process.stderr.write(line); }, now = Date.now(), scope = repoNow() }: {
  portFor?: (scope: string) => StaleRefusalPort; env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number; scope?: string;
} = {}): any[] {
  if (env[REVIEW_BLOCKED_SWITCH_ENV] === "off") return prs;
  const stamped = stampedNumbersOf({ prs, required, portFor, scope, now, log });
  return stamped.size === 0 ? prs : prs.map((pr) => (stamped.has(Number(pr?.number)) ? { ...pr, staleRefusal: stamped.get(Number(pr.number)) } : pr));
}

function stampedNumbersOf({ prs, required, portFor, scope, now, log }: { prs: any[]; required: string[] | null; portFor: (scope: string) => StaleRefusalPort; scope: string; now: number; log: (line: string) => void; }): Map<number, string> {
  const byNumber = new Map(prs.map((pr) => [Number(pr?.number), pr]));
  const stamped = new Map<number, string>();
  for (const { number } of reviewBlocked(prs, required)) {
    const oid = stampedRefusalOf({ number, pr: byNumber.get(number), portFor, scope, now, log });
    if (oid !== null) stamped.set(number, oid);
  }
  return stamped;
}

function stampedRefusalOf({ number, pr, portFor, scope, now, log }: { number: number; pr: any; portFor: (scope: string) => StaleRefusalPort; scope: string; now: number; log: (line: string) => void; }): string | null {
  const oid = staleRefusalOf(pr);
  if (oid === null) return null;
  if (staleRefusalRecorded(pr, oid)) return oid;
  return recordedOrSaid({ number, pr, oid, portFor, scope, now, log }) ? oid : null;
}

function recordedOrSaid({ number, pr, oid, portFor, scope, now, log }: { number: number; pr: any; oid: string; portFor: (scope: string) => StaleRefusalPort; scope: string; now: number; log: (line: string) => void; }): boolean {
  try {
    log(`pr-review-blocked: #${number} was refused at ${oid.slice(0, 8)}, the head is ${recordStaleRefusal({ pr, number, oid, portFor, scope, now }).slice(0, 8)} -- recorded on it, no order.\n`);
    return true;
  } catch (err) {
    log(`pr-review-blocked: COULD NOT RECORD the stale refusal on #${number} (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)}) -- it stays in the order.\n`);
    return false;
  }
}

function recordStaleRefusal({ pr, number, oid, portFor, scope, now }: { pr: any; number: number; oid: string; portFor: (scope: string) => StaleRefusalPort; scope: string; now: number; }): string {
  const head = String(pr.headRefOid);
  portFor(scope).postDecision({ tracker: TRACKER, scope, id: number }, { role: "work-gate", runId: `tick-${now}`, kind: "pr-review-blocked", text:
    `**work-gate, pr-review-blocked:** the review holding this pull request (\`CHANGES_REQUESTED\`) was posted at \`${oid.slice(0, 8)}\`, and the head is now \`${head.slice(0, 8)}\`, `
    + "pushed after it. The review is not about this head, so neither its author nor a manager was ordered about it (agent-org#489). Only a newer review lifts it, and "
    + "the reviewer seat is asked for one by `draft-awaiting-verdict`, as for any head with no review at its patch.\n\n"
    + `<!-- ${staleRefusalMarker(oid)} -->` });
  return head;
}

/**
 * PURE. agent-org#489: THE COMMIT A PULL REQUEST'S REFUSAL WAS POSTED AT WHEN NO REFUSAL ON IT STANDS AT THE HEAD IT HAS NOW, or `null` when that cannot be said.
 *
 * STALE ONLY WHEN EVERY `CHANGES_REQUESTED` ON IT IS POSITIVELY OLDER, which is the row's "only blocking review". Each one that fails the test below keeps the
 * pull request in the order, as today (EVERY DOUBT IS A WAKE, as #488 and #490 did it):
 *  - a refusal at the current head is live, whoever else refused earlier;
 *  - a refusal whose commit the payload does not name is not a comparison anybody made;
 *  - a refusal whose PATCH is the head's (#3045: a rebase, an update-branch) is the same work refused, so the rework is still owed. Only a patch KNOWN to be
 *    equal keeps it: a patch that could not be read (`patchUnchangedSince`'s `null`, a refused `withPatchIds` read) leaves the comparison to the commits, which is
 *    the row's own, and the reviewer seat is asked either way (`draftOrder` finds no verdict at a head it has not been written at).
 * `reviewStateOf` must say REFUSED too: GitHub's `reviewDecision` is what holds the pull request, and a list of reviews alone is not a decision.
 * @param pr the pull request as read, with its reviews, head and patch ids
 */
export function staleRefusalOf(pr: any): string | null {
  if (reviewStateOf(pr).code !== REVIEW_STATE.REFUSED) return null;
  const head = String(pr?.headRefOid ?? "");
  if (head === "" || !Array.isArray(pr?.reviews)) return null;
  const refusals = pr.reviews.filter((r: any) => r?.state === "CHANGES_REQUESTED").map((r: any) => String(r?.commit?.oid ?? ""));
  const hasNoLiveRefusal = refusals.length === 0 || refusals.some((oid: string) => oid === "" || oid === head || patchUnchangedSince(pr, oid) === true);
  if (hasNoLiveRefusal) return null;
  return refusalCommitOf(pr);
}
