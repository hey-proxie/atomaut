/**
 * Who a pull request belongs to: the ladder `ownerOfPr` climbs, the words each rung says, and the sessions the ladder ends on when nobody can be named.
 */
import { SESSION_PREFIX } from "../../../project/project-vocabulary.ts";
import { AUTOMATION_WRITER_LOGIN, CHAIRMAN_LOGINS } from "../../../review/review-trust.ts";
import { DEPENDENCY_BOT_LOGIN } from "../../../pulls/dependency-bot-login.ts";
import { sessionOf } from "../../vocabulary.ts";

/**
 * THE SESSION OF LAST RESORT FOR A RED PULL REQUEST (#2941). It can act: it holds the publish order, the rulings
 * and the freeze, and it is the one reader that may re-lane a PR to somebody. `product-manager` could not -- it
 * does not fix code, so every order that fell back to it was a turn spent finding out whose the PR was.
 */
export const UNOWNED_PR_SESSION = "ceo";


/**
 * WHERE A RED PULL REQUEST GOES WHEN ITS OWNER'S SESSION NO LONGER EXISTS (#3078). `ownerOfPr`'s `label` rung never outranks, so a
 * label naming a released session kept addressing the order to a workspace that was not there: `route` refused it on every tick
 * (30 ticks, 63 minutes, three PRs) and the PR it blocked held other rows out of the pool. `product-manager`, because the way out
 * is process -- put the label of a session that can on the PR -- and its brief already covers that. It is NOT `UNOWNED_PR_SESSION`:
 * that rung answers a PR nobody could name, and `ceo` is told so; here the order names the dead owner.
 */
export const DEAD_OWNER_FALLBACK = "product-manager";

/**
 * Who `task` belongs to, and on whose authority -- `ownerOfPr`'s rungs in words. The `ceo` rung says nobody could
 * be named, because an owner order that does not say so reads as the owner's own work and gets done by the wrong hands.
 * @param pr the pull request whose owner these words name
 * @param source one of `ownerOfPr`'s sources
 * @param task "rebase" or "fix"
 */
export function ownershipOf(pr: any, source: string, task: string) {
  if (source === "ceo") {
    return `NOBODY COULD BE NAMED as its owner (${nobodyBasis(pr, "no session label, no live session holding a row it closes or its branch names, and none stamped its worktree")}). You are the last answer: re-lane it to the session that should ${task} it (\`${SESSION_PREFIX}<name>\` on the PR), or close it if it was abandoned.`;
  }
  if (source === "label") return `It carries your session label, so the ${task} is yours.`;
  if (source === "dependency-bot") return `A dependency bot opened it and no session works such a pull request, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  if (source === "owner-gone") return `${capitalised(deadOwnerBasis(pr))}, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  if (source === "automation-writer") return `The writer app opened it on an \`automation/\` branch and no session works such a pull request, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  if (source === "chairman-author") return `The chairman opened it and no session works it, so the ${task} is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it.`;
  return `The ${task} is yours: ${notConvincedBasis(pr, source)}.`;
}

/**
 * The `owner-gone` basis in words, lower-case so a sentence can splice it in. A PR with no `session:` label (#5201) carries no label to name, so it says
 * so, and names the row it closes or its branch names. A PR whose label names an ENDED session says that, as it always did.
 * @param pr the pull request whose owner is gone or named
 */
export function deadOwnerBasis(pr: any) {
  if (!sessionOf(pr)) return `it carries no \`${SESSION_PREFIX}\` label, and ${deadOwnerRowClause(pr)}`;
  return `its \`${SESSION_PREFIX}\` label names \`${sessionOf(pr)}\`, which has ENDED, and ${deadOwnerRowClause(pr)}`;
}

/**
 * WHAT STATE THE DEAD OWNER'S ROW IS IN, in the clause every `owner-gone` sentence splices in (#4808). The rung answers three shapes and "the row it closed
 * is closed" is true of one: a row the owner left OPEN and back in the queue is not closed, and saying so would send the reader to a row that is not there.
 * A PR that closes no row at all (#5115) says so, rather than pointing at a row it never named. `closingRowsClosed` keeps its words, so a PR flagged before
 * #4808 reads as it did.
 * @param pr the pull request whose closing rows are read
 */
function deadOwnerRowClause(pr: any) {
  if (pr?.closingRowsNone) return "it closes no row";
  if (!sessionOf(pr)) return pr?.closingRowsClosed ? "the row it names is closed" : "the row it names is open and no session holds it";
  return pr?.closingRowsClosed ? "the row it closed is closed" : "the row it closes is open and no session holds it";
}

export const capitalised = (clause: string) => clause.charAt(0).toUpperCase() + clause.slice(1);

/**
 * WHO A PULL REQUEST BELONGS TO, BY A TOTAL FUNCTION (#2941): every pull request has exactly one answer, and the
 * last rung is a session that can act. A NEW NAME on purpose -- `work-gate.ts`'s `ownerOf(row)` answers a
 * different question (who a ROW is routed to).
 *
 * THE ORDER, and each rung reads a fact somebody else put on the PR object (`withPrOwners`), so this is pure:
 *   1. `label`        its own `session:` label. Never outranked -- except by the label itself being DEAD (#3093): a PR whose
 *                     `session:` label names a session recorded as ENDED (`withEndedLabels` puts `labelEnded` on it) is read
 *                     as unlabelled, because an order to a seat that is gone is refused on every tick, for ever.
 *   2. `closing-row`  the live session holding the one row it closes (#2882).
 *   3. `branch-row`   the live session holding the row its branch suffix `agent/<slug>-<n>` names (#2928).
 *   4. `branch-name`  a live session the head ref itself names: `agent/<session>` or a `worker-<n>` token.
 *   5. `stamp`        the live session that stamped the worktree the branch is checked out in (`.a11y-owner`).
 *   6. `dependency-bot` a pull request a dependency bot opened (#4624). NO session claims, labels or stamps one, so rungs 1-5 are blind to it
 *                     by construction and it used to fall to rung 7 as "nobody could be named": #4470, #4471 and #4472, an hour after #4386
 *                     closed the same class for agent-org's own pull requests. Its owner is `ceo` (the seat that rules on a dependency bump
 *                     and holds the publish order), and the ladder SAYS so, which is what keeps it out of `owner-unresolved`.
 *   7. `owner-gone`   a pull request whose label names an ENDED session AND whose named rows nobody holds: all CLOSED (#4644), OPEN and UNCLAIMED (#4808), or
 *                     it names NO row at all (`Closes: none`, #5115).
 *                     Rungs 2-5 each need a LIVE session holding an OPEN claimed row, so all failed. a11ign#4626 (label `session:worker-4624`, row
 *                     #4624 closed while it stayed open), a11ign#4805 (label `session:worker-4804`, row #4804 back in `backlog` with no claim) and a11ign#5115
 *                     (label `session:worker-5109`, `Closes: none`) landed on the `ceo` rung as "nobody could be named" when somebody could: the owner is known, and gone.
 *                     `product-manager` owns it (`DEAD_OWNER_FALLBACK`): the way out is process -- reclaim the row, re-label the PR to a session that can
 *                     act, or close it -- and the ladder SAYS so, which keeps it out of `owner-unresolved`. `withClosingRowOwners` sets
 *                     `closingRowsClosed` / `closingRowsUnheld` / `closingRowsNone` ONLY on a PR carrying `labelEnded`, so a label that stands, a row held by a
 *                     live session, an unreadable (empty) rows list, or no label at all is unchanged.
 *   8. `automation-writer` a pull request the writer app (`octo-sts`) opened on an `automation/` branch (a11ign/agent-org#1239), with nothing above
 *                     naming a session. Its reader is `ceo`, the lane of every workflow the writer regenerates. Without this rung a11ign/a11ign#5210 and
 *                     #5283 (`automation/docs-pin-write`, no label) reached `ceo` and were recorded as `owner-unresolved` for an address that was right.
 *   9. `chairman-author` a pull request the chairman opened (agent-org#950), with nothing above naming a session. Not a pull request nobody could
 *                     name: its reader is `ceo`, who holds the chairman's pull requests and the outage briefs, and a11ign/a11ign#5041 (the chairman's own
 *                     outage mitigation, branch `agent/scheduler-search-mitigation`, no label) reached rung 9 and was recorded as `owner-unresolved`, the
 *                     seventh time, for an address that was right. A label naming an ENDED session does not stop it: `ceo` is the chairman's reader
 *                     either way. Only `CHAIRMAN_LOGINS` -- never another person, never the worker account, so an unlabelled agent PR still falls to 10.
 *  10. `ceo`          nobody could be named. Never `product-manager` for a PR with no dead owner to name.
 * "Live" in rungs 2-5 is the same test #2912 made: the session still HOLDS A CLAIM on an open row. `isLiveSession`
 * is not asked, so a live session holding NO claim is answered by `ceo`, which can act.
 * @param pr the pull request whose owner is named
 */
export function ownerOfPr(pr: any): PrOwner {
  return namedOwnerRung(pr) ?? unownedOwnerRung(pr) ?? { session: UNOWNED_PR_SESSION, source: "ceo" };
}

/**
 * The rungs of the ladder that name a session ON the pull request, in order: the `label` it carries, then the `rowOwner`, `branchOwner` or
 * `stampOwner` a live session left on it. Returns `undefined` when no rung names one, so the caller falls through to the rungs that say nobody.
 * @param pr the pull request whose owner is being named
 */
function namedOwnerRung(pr: any): PrOwner | undefined {
  const label = sessionOf(pr);
  if (label && !pr?.labelEnded) return { session: label, source: "label" };
  if (pr?.rowOwner) return { session: pr.rowOwner.session, source: pr.rowOwner.source === "branch" ? "branch-row" : "closing-row" };
  if (pr?.branchOwner) return { session: pr.branchOwner.session, source: "branch-name" };
  if (pr?.stampOwner) return { session: pr.stampOwner.session, source: "stamp" };
  return undefined;
}

/**
 * The rungs of the ladder that say NOBODY owns the pull request, and why: a dependency bot opened it, its closing rows are gone, the writer app
 * opened it on an `automation/` branch, or the chairman opened it. Returns `undefined` when no rung applies, so the caller falls through to `ceo`.
 * @param pr the pull request that no rung above could name an owner for
 */
function unownedOwnerRung(pr: any): PrOwner | undefined {
  if (isDependencyBotPr(pr)) return { session: UNOWNED_PR_SESSION, source: "dependency-bot" };
  if (pr?.closingRowsClosed || pr?.closingRowsUnheld || pr?.closingRowsNone) return { session: DEAD_OWNER_FALLBACK, source: "owner-gone" };
  if (isAutomationWriterPr(pr)) return { session: UNOWNED_PR_SESSION, source: "automation-writer" };
  if (isChairmanAuthoredPr(pr)) return { session: UNOWNED_PR_SESSION, source: "chairman-author" };
  return undefined;
}

/** Who owns a pull request: the session or seat named for it, and the rung of `ownerOfPr`'s ladder that named it. */
export type PrOwner = { session: string; source: "label" | "closing-row" | "branch-row" | "branch-name" | "stamp" | "dependency-bot" | "owner-gone" | "automation-writer" | "chairman-author" | "ceo"; };

/**
 * Whether the chairman opened `pr` (agent-org#950). A chairman's pull request is no session's work, so no claim, label or stamp names one; `ceo` is
 * its reader, and `ownerOfPr` says so rather than reaching its last rung by falling off the ladder. An exact login, as every other read of
 * `CHAIRMAN_LOGINS` is: it names one person's account, never "any human" and never the shared worker account.
 */
export function isChairmanAuthoredPr(pr: any): boolean {
  return CHAIRMAN_LOGINS.includes(String(pr?.author?.login ?? ""));
}

/**
 * Whether the writer app opened `pr` on an `automation/` branch (a11ign/agent-org#1239). No session claims, labels or stamps one, so the
 * ladder names `ceo` for it rather than falling to "nobody could be named": `ceo` is the lane of every workflow the writer regenerates.
 * Both halves are required: a worker-authored pull request on an `automation/` branch, or the writer's on any other branch, is not this rung's.
 */
export function isAutomationWriterPr(pr: any): boolean {
  return AUTOMATION_WRITER_LOGIN.test(String(pr?.author?.login ?? "")) && String(pr?.headRefName ?? "").startsWith("automation/");
}

/** Whether a bot that updates dependencies opened `pr`. No session works such a pull request, so no claim, label or branch can name one. */
export function isDependencyBotPr(pr: any): boolean {
  return DEPENDENCY_BOT_LOGIN.test(String(pr?.author?.login ?? ""));
}

/**
 * WHY NOBODY COULD BE NAMED, in the words of the `ceo` rung (#3093). A label that names an ENDED session is not "no session
 * label": saying so would send `ceo` looking for a label that is on the PR, and hide that the fix is to replace it.
 * @param pr the pull request whose owner could not be named
 * @param unlabelled the clause for a PR that carries no label at all
 */
export function nobodyBasis(pr: any, unlabelled: string) {
  if (!pr?.labelEnded) return unlabelled;
  return `its \`${SESSION_PREFIX}\` label names \`${sessionOf(pr)}\`, which has ENDED (absent from herdr, and a teardown recorded its ending), `
    + "and no live session holds a row it closes, its branch names or stamped its worktree";
}

/**
 * Why the NOT CONVINCED rework is this session's, in the clause `notConvincedOrder` splices in.
 * @param pr the pull request whose rework is this session's
 * @param source one of `ownerOfPr`'s sources but `ceo`
 */
export function notConvincedBasis(pr: any, source: string) {
  if (source === "label") return "it carries your session label";
  if (source === "closing-row") return `the row it closes (#${pr?.rowOwner?.row}) is held by you`;
  if (source === "branch-row") return `its branch \`${pr.headRefName}\` was claimed for row #${pr?.rowOwner?.row}, which is held by you`;
  if (source === "branch-name") return `its branch \`${pr.headRefName}\` names you`;
  if (source === "dependency-bot") return "a dependency bot opened it and no session works such a pull request";
  if (source === "owner-gone") return deadOwnerBasis(pr);
  if (source === "automation-writer") return "the writer app opened it on an `automation/` branch and no session works such a pull request";
  if (source === "chairman-author") return "the chairman opened it and no session works it";
  return `the worktree its branch \`${pr.headRefName}\` is checked out in was stamped by you`;
}
