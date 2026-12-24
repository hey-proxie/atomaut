/**
 * The orders for a pull request GitHub's review requirement is holding: one set order for the unlabelled ones and the ones no session works,
 * and one order per labelled refused pull request, with the words of its refusal's comparison to the head.
 */
import { REPO } from "../../../project/project-identity.ts";
import { reviewerSeat, subjectMention, subjectRef } from "../../../review/review-attribution.ts";
import { REVIEW_STATE } from "../../pr-state.ts";
import { SESSION_PREFIX } from "../../../project/project-vocabulary.ts";

/**
 * #2084: ONE ORDER PER GREEN, UNHELD PULL REQUEST THAT GITHUB'S REVIEW REQUIREMENT IS HOLDING.
 *
 * THE BLIND SPOT, AND IT IS THE LAST ONE IN THIS FAMILY. `pr-checks-failing` names a red PR,
 * `pr-green-unarmed` names a green one nothing armed, and `queue-stalled.ts` names an armed one that
 * cannot merge -- and NONE of them can see a pull request that is green, unheld, armed, and refused by
 * GitHub's own `reviewDecision`. Measured 2026-09-23: #2049 sat in exactly that state for over seven hours
 * on a stale `CHANGES_REQUESTED` posted at a head the author had already fixed, and every org read
 * returned green-and-armed. Measured again at `468a74f1b` while this was being built: #2198, opened ready
 * at 17:39:37Z with ZERO reviews, `mergeStateStatus: BLOCKED`, `reviewDecision: REVIEW_REQUIRED`, armed --
 * and `decide` returned no order of any kind for it.
 *
 * THAT SECOND READING IS THE MEASUREMENT THE ROW ASKED FOR, AND IT SETTLES A QUESTION IT LEFT OPEN.
 * #2084 says of this done-when that "done-when 1 removes most of the need for it". It does not. #2198 has
 * NO REVIEW TO DISMISS -- it is a docs-and-tests PR, which `agent-practices.md` says opens READY rather
 * than as a draft, so the reviewer lane never sees it: until #2176 `draftOrder` returned `null` on its first
 * line for anything that is not a draft. Dismissing stale reviews cannot reach a pull request that has none. The
 * two halves of this row are therefore NOT the same fact stated twice, and the evidence is one PR that
 * neither half alone would have found.
 *
 * `product-manager`, AND ONE ORDER FOR THE SET -- `greenUnarmedOrders`' shape, for its reasons and one
 * more. The routing rule makes `product-manager` first reader for "the queue and process", and
 * `agent-practices.md` already gives it this exact act: "a draft with no verdict 30 minutes after the
 * author's prompt is reported to `product-manager`, who re-prompts once and then tells `ceo`". So this
 * cause needs no new reviewer-prompting machinery -- it hands an existing owner a state they could not
 * previously see. #2084 warned against building the reviewer half without measuring the remainder, and
 * routing to the reader whose brief already covers re-prompting is how that warning is honoured rather
 * than argued with.
 *
 * KEYED ON THE SET WITH EACH DECISION IN IT, AND DELIBERATELY NOT ON THE HEAD. A head in the key would
 * re-fire on every push, which during a rework is every few minutes; the STATE is what has to change
 * before the question is a new one. This also makes the key the row's own diagnosis in one string: with
 * `dismiss_stale_reviews: false` a push leaves `CHANGES_REQUESTED` standing, so the key does not move and
 * `product-manager` is not re-woken about an unchanged refusal -- and once it is `true`, that same push
 * dismisses the review, the decision becomes `REVIEW_REQUIRED`, the key moves, and the order fires with
 * the state that now needs a reviewer.
 *
 * #2283, THE #2001 PRINCIPLE APPLIED TO THIS CAUSE: A PULL REQUEST THAT CARRIES A `session:` LABEL IS THAT
 * SESSION'S ORDER, and only an unlabelled one stays in the set order below. `ceo`'s rule is that an order whose
 * subject carries a machine-readable owner goes to that owner, and `failingChecksOrder` and `notConvincedOrder`
 * already do it. It holds here because the reader has the label (`reviewBlocked` reads it off the same list) and
 * the one state it routes to a session is the author's to act on: a REFUSED pull request, whose rework the author owes.
 * (#3592: AWAITING_REVIEW is not routed here at all -- `draftOrder` starts its reviewer.)
 *
 * `UNRECOGNISED` STAYS AT `product-manager` WHOEVER OWNS THE PR (`ownedBy`). It is a value of GitHub's this gate
 * has never seen -- a fact about the gate's vocabulary, which the author can neither read nor fix.
 *
 * KEYED ON THE STATE AND NEVER THE HEAD, for the set order and the per-PR ones alike (#2084): the per-PR key is
 * `<session>/pr-review-blocked/pr-<n>/<CODE>`, so a push during a rework does not re-fire it. The head
 * is in the PROMPT of a refusal instead, as its first fact, where it informs without re-waking.
 * @param blocked the pull requests GitHub's review decision holds, each with its code and why
 */
export function reviewBlockedOrders(blocked: {
        number: number; code: string; why: string; session?: string | null; head?: string;
        refusedAt?: string | null;
    }[]): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const owned = blocked.filter(ownedBy);
  const unowned = blocked.filter((b) => !ownedBy(b));
  return [...reviewBlockedSetOrder(unowned), ...owned.map(ownedReviewBlockedOrder)];
}

/**
 * A pull request whose blocked state is its own session's to act on: labelled and REFUSED. A pull request awaiting review is its reviewer's, never reported here.
 * @param b the blocked pull request
 * @param b.code the review state's code
 * @param b.session the session on the pull request's label, or null
 */
function ownedBy(b: { code: string; session?: string | null; }) {
  return Boolean(b.session) && b.code === REVIEW_STATE.REFUSED;
}

/**
 * The unlabelled set, and every UNRECOGNISED one: ONE order for `product-manager`.
 * @param blocked the pull requests in the set
 */
function reviewBlockedSetOrder(blocked: { number: number; repoKey?: string; code: string; why: string; refusalLifted?: boolean; }[]) {
  if (blocked.length === 0) return [];
  const key = blocked.map((b) => `${subjectRef(b.repoKey, b.number)}:${b.code}`).join(".");
  return [{
    session: "product-manager",
    cause: "pr-review-blocked",
    subject: "pr-review-blocked",
    discriminator: key,
    prompt: reviewBlockedSetPrompt(blocked),
    causeKey: `product-manager/pr-review-blocked/${key}`,
  }];
}

function reviewBlockedSetPrompt(blocked: { number: number; repoKey?: string; code: string; why: string; refusalLifted?: boolean; }[]): string {
  return `${blocked.length} pull request(s) are green on every required check and NOT held, and `
    + "GitHub's own `reviewDecision` is holding them:\n"
    + blocked.map((b) => `  ${subjectMention(b)}  ${b.code} -- ${b.why}${liftedNote(b)}`).join("\n") + "\n"
    + reviewBlockedSetAdvice()
    + reviewBlockedSetNotes();
}

function reviewBlockedSetAdvice(): string {
  return "NO QUEUE READ IN THIS REPOSITORY TOUCHED THIS FIELD BEFORE #2084 -- only `row-claim`'s own "
    + "claim refusal -- which is why a pull request in this state read as healthy everywhere: #2049 "
    + "was green and armed and unmergeable for over seven hours, and no org read could say why.\n"
    + "REFUSED is a reviewer's `CHANGES_REQUESTED`, and it does NOT clear by being pushed past. Decide "
    + `whether it stands: rework belongs to the session on the PR's \`${SESSION_PREFIX}\` label, and a newer `
    + "review is the only thing that lifts it.\n";
}

function reviewBlockedSetNotes(): string {
  return "A REFUSAL AT A HEAD THE AUTHOR HAS ALREADY FIXED IS THE #2084 SHAPE -- compare the review's "
    + "commit against `headRefOid` before routing rework nobody owes.\n"
    + "IF A PR HERE SHOULD NOT MERGE, a `hold:` label removes it from this set at once, read by the "
    + "same predicate this order used. One you merely skip stays in the set.";
}

/**
 * THE SENTENCE A LIFTED REFUSAL ADDS TO ITS LINE. Nobody owes rework for it (it was posted for a check that has since cleared at an equal
 * patch, a defect that was in the base), so the set order must not read as one more refusal to chase: its reviewer seat is asked by `draft-awaiting-verdict`.
 * @param refused the refused pull request
 * @param refused.refusalLifted whether the refusal was lifted
 */
function liftedNote(refused: { refusalLifted?: boolean; }) {
  return refused.refusalLifted === true
    ? " [LIFTED: posted while a check failed, and none fails at this head with the same patch; no rework is owed -- a fresh review from its reviewer seat is the remedy]"
    : "";
}

/**
 * One labelled pull request's order, to the session on its label. PER PULL REQUEST, where the set order is one
 * for the set: this is one author's one branch, and a set order would wake them about work that is not theirs.
 * @param blocked the pull request, with its session and code
 * @param blocked.number the pull request's number
 * @param blocked.repoKey the repository's key, when it is not the primary one
 * @param blocked.code the review state's code
 * @param blocked.session the session on the pull request's label, or null
 * @param blocked.head the head the refusal was read at
 * @param blocked.refusedAt the head the refusing review was posted at, or null
 * @param blocked.patchUnchanged whether the patch is the same as when it was refused
 */
function ownedReviewBlockedOrder(blocked: { number: number; repoKey?: string; code: string; session?: string | null; head?: string; refusedAt?: string | null; patchUnchanged?: boolean | null; }) {
  const session = String(blocked.session);
  return {
    session,
    cause: "pr-review-blocked",
    subject: `pr-${subjectRef(blocked.repoKey, blocked.number)}`,
    discriminator: blocked.code,
    prompt: refusedPrompt(blocked),
    causeKey: `${session}/pr-review-blocked/pr-${subjectRef(blocked.repoKey, blocked.number)}/${blocked.code}`,
  };
}

/** The facts of one refused pull request that its prompt is built from. */
type RefusedPull = {
  number: number; repo?: string; repoKey?: string; head?: string; refusedAt?: string | null; patchUnchanged?: boolean | null;
  refusalLifted?: boolean;
};

/**
 * THE FIRST FACT IS THE COMPARISON, and it decides what the rest means (#2084: #2049 sat seven hours on a
 * refusal posted at a head the author had already fixed). Three readings, and the third is not the first:
 * the refusal is at the current head, at an OLDER head, or the payload named no commit at all. A verdict is valid for a patch on a base: a refusal posted while a check failed, which no check fails at this head, refused something that is not in this patch, so there is no rework to do and only a fresh look lifts it. A head with the same patch is the same work, so the refusal stands at it and the rework is the author's.
 * @param refused the pull request and the review that refused it
 * @param refused.number the pull request's number
 * @param refused.repo the repository, when it is not the primary one
 * @param refused.repoKey the repository's key, when it is not the primary one
 * @param refused.head the head the pull request is at
 * @param refused.refusedAt the head the refusing review was posted at, or null
 * @param refused.patchUnchanged whether the patch is the same as when it was refused
 * @param refused.refusalLifted whether the refusal was lifted
 */
function refusedPrompt(refused: RefusedPull) {
  const head = refused.head ?? "";
  const ownership = refused.refusalLifted === true && refused.refusedAt !== head
    ? "It carries your session label, so asking is yours."
    : "It carries your session label, so the rework is yours. Read what the review names and fix that. "
      + "If you believe the refusal is wrong, that is an escalation to `product-manager`, not a call you make here.";
  return `${subjectMention(refused)} is green on every required check and NOT held, and a reviewer's `
    + "`CHANGES_REQUESTED` is holding it.\n"
    + `${refusalFactOf(refused, head)}\n${ownership}`;
}

function refusalFactOf(refused: RefusedPull, head: string): string {
  const refusedAt = refused.refusedAt;
  if (!refusedAt || !head) return noCommitFact(refused);
  if (refusedAt === head) return refusedAtHeadFact(head);
  if (refused.refusalLifted === true) return refusedLiftedFact(refused, refusedAt, head);
  if (refused.patchUnchanged === true) return refusedPatchFact(refused, refusedAt, head);
  return refusedStandsFact(refused, refusedAt, head);
}

function noCommitFact(refused: RefusedPull): string {
  return "The payload names no commit for the refusing review, or no head: read it with "
    + `\`gh api repos/${refused.repo ?? REPO}/pulls/${refused.number}/reviews\` and compare its \`commit_id\` against \`headRefOid\` `
    + "before doing anything.";
}

function refusedAtHeadFact(head: string): string {
  return `The refusal was posted AT the current head \`${shortOid(head)}\`: it is live and the rework is yours.`;
}

function refusedLiftedFact(refused: RefusedPull, refusedAt: string, head: string): string {
  return `The refusal was posted at \`${shortOid(refusedAt)}\` while a check was failing, and the head is now \`${shortOid(head)}\` with none failing: `
    + "what it refused was not in this patch, so there is no rework to do. Only a newer review lifts it, so "
    + `ask \`${reviewerSeat(refused)}\` for a fresh look at the head (\`pnpm run prompt:session ${reviewerSeat(refused)} "${subjectMention(refused)} ..."\`; `
    + "a QUEUED exit 2 is delivery, do not retry).";
}

function refusedPatchFact(refused: RefusedPull, refusedAt: string, head: string): string {
  return `The refusal was posted at \`${shortOid(refusedAt)}\` and the head is now \`${shortOid(head)}\`, but the PATCH is unchanged since: `
    + "what the review refused is still what this pull request does, so the refusal stands at the same work, the rework is yours, "
    + `and a re-ask of \`${reviewerSeat(refused)}\` is not owed. Only a changed patch earns a fresh look.`;
}

function refusedStandsFact(refused: RefusedPull, refusedAt: string, head: string): string {
  return `The refusal was posted at \`${shortOid(refusedAt)}\` and the head is now \`${shortOid(head)}\`: `
    + "you pushed after it, and the refusal STILL STANDS. A push does not clear it; only a newer review "
    + `does, so ask \`${reviewerSeat(refused)}\` for a fresh look at the head (\`pnpm run prompt:session `
    + `${reviewerSeat(refused)} "${subjectMention(refused)} ..."\`; a QUEUED exit 2 is delivery, do not retry).`;
}

const shortOid = (oid: string) => oid.slice(0, 8);
