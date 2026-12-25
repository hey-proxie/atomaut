/**
 * The pipeline lane's code-owner review cause: the open pull requests under `.github/workflows/` that the code owner has not yet reviewed at their current head, and the one order that asks the code owner for those reviews.
 */
import { subjectIdentity, subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { loadLanes, isInLane, MANAGERS_APP_LOGINS } from "../../ownership/lane-ownership.ts";
import { decidedBy } from "../../decisions/decided-by.ts";
import { sessionOf } from "../vocabulary.ts";

/**
 * A lane's role-name owner, spelled as the GitHub login CODEOWNERS names -- `codeowners-lane-sync.test.ts`'s
 * own `ROLE_LOGIN`, deliberately re-asserted here rather than shared: `docs/lane-ownership.json` names the
 * ROLE ("ceo") and never the account, and a shared module would make the mapping look derived from a file
 * that does not carry it.
 *
 * `ceo` HAS NO ENTRY (a11ign#5044 step 2). The login that held it was the `a11ign-ai-leads` App, and an App cannot
 * be a code owner (a11ign#4981), so the review CODEOWNERS asks for can never be given by that account. With no login
 * for the pipeline lane's owner, `pipelineCodeownerReviewMissing` names nothing: the cause is retired, and the
 * owned-path check (`owned-path-signoff.ts`) is what answers for owned paths now. Restoring `ceo` here turns the
 * #1959 retirement test red.
 */
const ROLE_LOGIN: Readonly<Record<string, string>> = Object.freeze({});

/**
 * PURE. #1959: every open pull request CODEOWNERS assigns to the pipeline lane's owner and that owner has
 * not reviewed at the head it has now (`ownerHasReviewed`: an approval or a refusal; a refusal left the pull request
 * here and re-asked for a review already given, a11ign/agent-org#483) -- the gap nothing asked about before this row. `reviewDecision` alone cannot say WHO
 * approved, only that GitHub is satisfied, and measured 2026-09-22: `DanBeckDev` (`ceo`'s login) has never
 * authored a formal GitHub review in this repository, so a pipeline PR could sit indefinitely on an
 * unanswered CODEOWNERS request -- advisory today, a hard merge block the moment #1756's flip lands.
 *
 * EXCLUDES A PR THE OWNER AUTHORED. GitHub will not request a review from a pull request's own author, so
 * no such request is ever outstanding for one, and the bypass allowance #2022 requires covers exactly this
 * case -- checked explicitly rather than left to `reviews` staying empty, so a future change to how GitHub
 * reports self-authored PRs cannot silently start firing this cause on `ceo`'s own work.
 *
 * `prFiles` IS `comparablePrFiles`'S OUTPUT, NOT `pr.files` RE-READ. That function already drops any PR
 * whose file list does not match its `changedFiles` count (`gh pr list --json files` truncates at 100; `readPrs` pages
 * such a PR first since #3365, and one it could not page still drops out), so
 * this cause inherits the same guarantee: it can be silent about a PR the gate cannot see the whole of, but
 * it can never fire on a partial list and miss the path that mattered.
 *
 *
 * Files are keyed by repository and number, since two repositories' open pull requests share numbers.
 *
 * @param prs the open pull requests, each with its author and repository
 * @param prFiles the changed file paths of each open pull request, keyed by number and repository
 * @returns ascending by PR number
 */
export function pipelineCodeownerReviewMissing(prs: any[], prFiles: { number: number; files: string[]; repoKey?: string; }[]): { number: number; repoKey?: string; session: string | null; }[] {
  const lane = pipelineLane();
  const login = lane && (ROLE_LOGIN as Record<string, string>)[lane.owner];
  if (!login) return [];
  const filesByRef = new Map(prFiles.map((p) => [subjectRef(p.repoKey, p.number), p.files]));
  return prs
    .filter((pr) => pr.author?.login !== login)
    .filter((pr) => touchesOwnedLanePath(filesByRef.get(subjectRef(pr.repoKey, pr.number)) ?? [], lane))
    .filter((pr) => !ownerHasReviewed(pr, login, lane.owner))
    .map((pr) => ({ number: Number(pr.number), ...subjectIdentity(pr), session: sessionOf(pr) }))
    .sort((a, b) => a.number - b.number);
}

/**
 * Does this PR touch a path CODEOWNERS actually assigns to the lane's owner -- inside `paths` and outside
 * every `except` entry, the same last-matching-pattern rule GitHub applies to the file itself. A PR
 * touching ONLY an excepted path (`.github/workflows/consumer-gate.yml`) answers `false`.
 *
 * @param files the changed file paths of the pull request
 * @param lane the lane's path patterns and its exceptions
 * @param lane.paths the path patterns the lane owns
 * @param lane.except the path patterns the lane gives up, which win over `paths`
 */
function touchesOwnedLanePath(files: string[], lane: { paths: string[]; except?: string[]; }) {
  return files.some((f) => isInLane(f, lane.paths) && !isInLane(f, lane.except ?? []));
}

/**
 * `docs/lane-ownership.json`'s pipeline lane (`.github/workflows/`, owner `ceo`), or `null` when the file
 * cannot be read.
 *
 * `null` IS CANNOT-ASK, NEVER "NOTHING OWNS THE PIPELINE" -- `loadLanes`'s own rule: a check that answers
 * "clear" because it could not find its own rules is worse than no check, and `pipelineCodeownerReviewMissing`
 * below reads this return the same way.
 */
function pipelineLane(): { owner: string; paths: string[]; except?: string[]; } | null {
  return loadLanes()?.lanes.find((laneEntry) => laneEntry.lane === "the pipeline") ?? null;
}

/**
 * The environment variable that puts `pipelineCodeownerReviewMissing` back to counting an `APPROVED` review only. SET TO `1` it is
 * the revert; unset (the ordinary case) a refusal on the pull request's current head settles the cause too.
 */
export const CODEOWNER_REVIEW_APPROVED_ONLY_ENV = "ATOMAUT_CODEOWNER_REVIEW_APPROVED_ONLY";

/**
 * Has the code owner already given this pull request the review CODEOWNERS asks for? `APPROVED` or `CHANGES_REQUESTED` on the head the
 * pull request has NOW: a push after a refusal is new work the owner has not seen, so it is asked again, and `COMMENTED` and `DISMISSED`
 * settle nothing (a comment is not a review and does not satisfy CODEOWNERS). `reviews[].commit.oid` is the sha the review was posted
 * against; `latestReviews[]` carries it as the empty string, which is why `readPrs` asks for `reviews`.
 *
 * A REVIEW IS STALE ONLY WHEN BOTH SHAS ARE KNOWN AND DIFFER. A review with no `commit.oid`, or a pull request the read gave no
 * `headRefOid`, cannot be shown to be on an older head (absence is not proof): an `APPROVED` there settles the cause exactly as it did
 * before this row (`#1959 (c)` pins it), and a `CHANGES_REQUESTED` there does not, because it is the NEW settling state and is counted
 * only on evidence that it is on the head the pull request has.
 *
 * @param pr the pull request, with its reviews and current head
 * @param login the code owner's GitHub login
 * @param seat the lane's role name, such as "ceo"
 */
function ownerHasReviewed(pr: any, login: string, seat: string): boolean {
  const approvedOnly = process.env[CODEOWNER_REVIEW_APPROVED_ONLY_ENV] === "1";
  const head = typeof pr.headRefOid === "string" ? pr.headRefOid : "";
  return (pr.reviews ?? []).some((review: any) => {
    if (!isOwnersReview(review, login, seat)) return false;
    if (approvedOnly) return review?.state === "APPROVED";
    const at = typeof review?.commit?.oid === "string" ? review.commit.oid : "";
    if (at !== "" && head !== "") return (review?.state === "APPROVED" || review?.state === "CHANGES_REQUESTED") && at === head;
    return review?.state === "APPROVED";
  });
}

/**
 * #796 (`ceo`'s ruling on the row): A REVIEW COUNTS AS THE OWNER'S WHEN ITS AUTHOR IS THE OWNER'S LOGIN, OR IS THE MANAGERS APP AND ITS BODY'S
 * `decided-by` MARKER NAMES THE OWNER'S SEAT. A manager's review is authored by `a11ign-managers[bot]` since #4911's flip, which no comparison
 * with `a11ign-ai-leads` can match, so the cause re-fired on a head `ceo` had approved. The App is shared by `ceo`, `product-manager` and
 * `orchestrator`, so its login alone must NOT clear the cause (a `product-manager` approval is not the code owner's): the marker is the only
 * thing that names the seat, and `decidedBy` reads its LAST one, the line `plugins/github/wrapper/gh` appends, so a quoted marker earlier in the body does not
 * speak for the review. `seat` is the lane's role ("ceo").
 *
 * AUTHORSHIP IS NOT EXTENDED, and `pipelineCodeownerReviewMissing`'s own-PR exemption still compares with `login` alone: the App authors for
 * every manager, so a PR it authored is not "the owner's own".
 *
 * @param review the review as the reads gave it
 * @param login the code owner's GitHub login
 * @param seat the lane's role name, such as "ceo"
 */
function isOwnersReview(review: any, login: string, seat: string): boolean {
  const author = review?.author?.login;
  if (author === login) return true;
  return MANAGERS_APP_LOGINS.includes(author) && decidedBy(review?.body) === seat;
}

/**
 * ONE ORDER NAMING EVERY PULL REQUEST STILL MISSING ITS CODE-OWNER REVIEW -- `greenUnarmedOrders`'s shape
 * and for its reason: the set is what makes the cause self-clearing, keyed on WHICH pull requests are
 * still waiting rather than on any one push, so a review that clears one leaves it out of the next key.
 *
 * `ceo` ALWAYS, WHOEVER OPENED THE PULL REQUEST -- unlike `pr-review-blocked`'s owned/unowned split, the
 * act this order asks for (`ceo` posting a formal review) is never a labelled session's to do; the label,
 * when there is one, is named in the prompt only so `ceo` knows whose branch it is.
 *
 * @param missing the pull requests still waiting for the code owner's review
 */
export function pipelineCodeownerReviewOrders(missing: { number: number; repoKey?: string; session: string | null; }[]) {
  return missing.length === 0 ? [] : [codeownerReviewOrder(missing)];
}

function codeownerReviewOrder(missing: { number: number; repoKey?: string; session: string | null; }[]) {
  const key = missing.map((m) => subjectRef(m.repoKey, m.number)).join(".");
  return {
    session: "ceo", cause: "pr-codeowner-review-missing", subject: "pr-codeowner-review-missing", discriminator: key,
    prompt: codeownerReviewPrompt(missing), causeKey: `ceo/pr-codeowner-review-missing/${key}`,
  };
}

function codeownerReviewPrompt(missing: { number: number; repoKey?: string; session: string | null; }[]): string {
  const named = missing.map((m) => `${subjectMention(m)}${m.session ? ` (${m.session})` : ""}`).join(", ");
  return `${missing.length} open pull request(s) touch a \`.github/workflows/\` path CODEOWNERS `
    + `assigns to you and carry NO APPROVED or CHANGES_REQUESTED review from you on their current head: ${named}.\n`
    + "Nothing asked for this review before #1959: `reviewDecision` alone cannot say the approval came "
    + "from the code owner, and you have never authored a formal GitHub review in this repository. It is "
    + "advisory today -- #1756 (still open) is what turns it into a hard merge block.\n"
    + "Review each and post a formal GitHub review (approve or request changes) -- a comment on the "
    + "pull request is not a review and does not satisfy CODEOWNERS.";
}
