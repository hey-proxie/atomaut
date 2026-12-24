/**
 * The orders for a Ready row whose branch is already on `origin` (#2031), and the sentence about an open pull request on that branch (#3010).
 */

import { CLAIM_LABEL, READY_LABEL } from "../../claims/claim-labels.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { branchesToReplace } from "../reads.ts";
import { MAX_ROW_ORDERS_PER_TICK, labelsOf, laneOwnerOf, sessionOf } from "../vocabulary.ts";

/**
 * A READY ROW WHOSE WORK IS ALREADY ON `origin`, SAID OUT LOUD -- #2031.
 *
 * #2014 bought the interception at CLAIM time: a session that tries to claim such a row is refused and
 * told where the work is. IT SAYS NOTHING TO ANYONE WHO NEVER ATTEMPTS A CLAIM, and this gate -- which is
 * what actually offers rows to the org -- was one of those readers. Measured 2026-09-22 on #2000: the
 * branch was pushed at 21:02:36Z, the row read `ready` with no `session:` label until 21:22Z, and
 * `gh pr list --head <branch> --state all` returned `[]` throughout. The gate offered it as
 * `ready-row-unclaimed` every two minutes, because `ready` with no `session:` label was the entire
 * question it asked.
 *
 * IT NAMES THE BRANCH AND ITS SHA AND CONCLUDES NOTHING ELSE. A branch on `origin` whose name ends in
 * this row's number means the work EXISTS; it cannot tell finished work from abandoned work, and #2031's
 * own "what this will NOT fix" says so rather than leaving it implied. So the prompt sends the reader to
 * the branch with two commands that spend no pool, and names the three exits rather than asserting one.
 *
 * ROUTED TO THE LANE OWNER, ELSE `product-manager`. This is a QUEUE-STATE fact -- a row the board
 * advertises as startable that is not -- and `product-manager` is this org's first reader for rows, the
 * queue and holds (the chairman's 2026-09-14 routing direction). It is deliberately NOT routed to
 * `engineers`: the pool's answer to a row is to CLAIM it, which is the one action #2014 already refuses.
 *
 * A JUDGMENT CAUSE (`JUDGMENT_CAUSES`), because its answer is durable. "This branch is abandoned, leave
 * it" does not change the row, the branch or the sha, so an ACTION cause's twenty-minute expiry would
 * re-offer the identical question until the STUCK cap stopped it -- the cost `lane-backlog-unpromoted`
 * paid on #1564. The key carries the sha, so a PUSH to that branch is a new question and reaches the
 * owner immediately.
 *
 * @param readyRows the `ready` rows (`readReadyRows`)
 * @param options the reads the orders are made from; each field is optional
 * @param options.rowBranches `readRowBranches`'s answer. `null` (the default) is "not asked or refused" and emits NOTHING:
 *        a tick that could not reach `origin` must not invent this condition, and must not report a
 *        false all-clear either -- it simply says nothing new, which is what it did before #2031.
 * @param options.openPrs the open pull requests the tick already
 *        read (#3010). A branch one of them is on is NOT unshipped, so its order names the PR and `--adopt` instead of
 *        advising "open its pull request". Absent is none, and the order is exactly what #2031 wrote.
 * @param options.branchPrs `readBranchPrs`'s answer (#3892). A row whose branches
 *        are all closed-unmerged is OFFERED by `rowOrders` and gets no order here: asking `product-manager` to read a branch that was closed on purpose is the dead end this fixes.
 * Rows are walked oldest first, since a queue that hands out its newest rows first starves its oldest, and the number is a row number, so ascending is oldest.
 * Only unclaimed rows are the population: a claimed row already has a session that knows about its own branch, and `claimed-row-amended` is the cause that speaks to a holder. `CLAIM_LABEL` goes with `session:` because `row-claim.ts` writes the two together.
 */
export function rowBranchOrders(readyRows: any[], { rowBranches = null, openPrs = [], branchPrs = null }: {
    rowBranches?: { branch: string; head: string; row: number; }[] | null; openPrs?: { number: number; headRefName?: string; labels?: any[]; }[]; branchPrs?: { branch: string; number: number; state: string; }[] | null;
} = {}): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  if (!Array.isArray(rowBranches)) return [];
  return unshippedOrdersOf(readyRows, { byRow: branchIndex(rowBranches), replaceable: branchesToReplace(rowBranches, branchPrs) }, openPrs);
}

type UnshippedIndex = {
  byRow: Map<number, { branch: string; head: string; }[]>;
  replaceable: Map<number, { branch: string; head: string; prs: number[]; }[]>;
};

function unshippedOrdersOf(readyRows: any[], index: UnshippedIndex, openPrs: { number: number; headRefName?: string; labels?: any[]; }[]) {
  const orders = [];
  const oldestFirst = [...readyRows].sort((a, b) => Number(a.number) - Number(b.number));
  for (const row of oldestFirst) {
    orders.push(...unshippedOrderFor(row, index, openPrs));
    if (orders.length >= MAX_ROW_ORDERS_PER_TICK) break;
  }
  return orders;
}

function unshippedOrderFor(row: any, { byRow, replaceable }: UnshippedIndex, openPrs: { number: number; headRefName?: string; labels?: any[]; }[]) {
  if (sessionOf(row) || labelsOf(row).includes(CLAIM_LABEL)) return [];
  const pushed = byRow.get(Number(row.number)) ?? [];
  if (pushed.length === 0 || replaceable.has(Number(row.number))) return [];
  return [unshippedOrder({ row, pushed, openPr: openPrOnBranch(pushed, openPrs) })];
}

/**
 * PURE. `readRowBranches`'s flat listing, indexed by row number.
 *
 * An ABSENT or `null` listing yields an EMPTY index, and every caller then behaves exactly as it did
 * before #2031 -- that is the degradation `readRowBranches`'s `null` is for, expressed once here rather
 * than as a branch at each of the two call sites.
 * @param rowBranches the branch listing, one entry per branch, or null when it was not read
 */
export function branchIndex(rowBranches: { branch: string; head: string; row: number; }[] | null | undefined): Map<number, { branch: string; head: string; }[]> {
  const byRow: Map<number, { branch: string; head: string; }[]> = new Map();
  for (const found of rowBranches ?? []) addBranchToRow(byRow, found);
  return byRow;
}

function addBranchToRow(byRow: Map<number, { branch: string; head: string; }[]>, found: { branch: string; head: string; row: number; }): void {
  const list = byRow.get(found.row) ?? [];
  list.push({ branch: found.branch, head: found.head });
  byRow.set(found.row, list);
}

/**
 * #3010: THE OPEN PULL REQUEST, IF ANY, THAT ONE OF THESE BRANCHES IS ON. Read off the `pr list` the tick already made,
 * so it spends no pool -- `readRowBranches` is API-free on purpose and a per-row `gh pr list --head` would undo that.
 * @param pushed the branches on `origin` that carry the row's number
 * @param openPrs the open pull requests the tick already read, or null when none were
 */
function openPrOnBranch(pushed: { branch: string; head: string; }[], openPrs: { number: number; headRefName?: string; labels?: any[]; }[] | null | undefined): { number: number; branch: string; holder: string | null; } | null {
  for (const pr of Array.isArray(openPrs) ? openPrs : []) {
    const found = pushed.find(({ branch }) => branch === pr.headRefName);
    if (found) return { number: pr.number, branch: found.branch, holder: sessionOf(pr) };
  }
  return null;
}

/**
 * The order itself, split out so `rowBranchOrders` stays a walk over rows (the Stepdown Rule, and the
 * same seam `claimedRowAmendedOrders`/`amendedOrder` already use).
 * The PR is part of the key, so an order already spent for the bare branch does not suppress the one that says a PR exists.
 * @param args what the order is about
 * @param args.row the ready row
 * @param args.pushed the branches on `origin` that carry its number
 * @param args.openPr the open pull request on one of those branches, or null
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * measured 2026-09-22 on #2000: its branch sat pushed for 20 minutes while the row read `ready`, and a second session was routed into the
 * same three Region paths.
 */
function unshippedOrder({ row, pushed, openPr }: { row: any; pushed: { branch: string; head: string; }[]; openPr: { number: number; branch: string; holder: string | null; } | null; }) {
  const owner = laneOwnerOf(row) ?? "product-manager";
  const key = pushed.map(({ branch, head }) => `${branch}@${head}`).sort().join("+") + (openPr ? `#pr${openPr.number}` : "");
  return {
    session: owner,
    cause: "row-branch-unshipped",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: key,
    prompt: unshippedPrompt({ row, pushed, openPr }),
    causeKey: `${owner}/row-branch-unshipped/row-${subjectRef(row.repoKey, row.number)}/${key}`,
  };
}

function unshippedPrompt({ row, pushed, openPr }: { row: any; pushed: { branch: string; head: string; }[]; openPr: { number: number; branch: string; holder: string | null; } | null; }) {
  return `Row ${subjectMention(row)} reads \`${READY_LABEL}\` and unclaimed, but ${branchesText(pushed)}.\n`
    + "THE BOARD IS SAYING SOMETHING THAT IS NOT TRUE, and until this is settled the gate has STOPPED "
    + `offering ${subjectMention(row)} as a fresh start -- so nobody will be routed into work that may already exist.\n`
    + (openPr ? openPrSentence({ row, openPr }) : unpushedSentence(pushed[0].branch))
    + waitSentenceOf(row);
}

function waitSentenceOf(row: any): string {
  return "IF IT NEEDS A WAIT INSTEAD, that goes in a FIELD and not a comment: `Not-before: YYYY-MM-DD` in "
    + `the body, \`gh issue edit ${row.number} --add-blocked-by <n>\`, or \`${ANSWER_PREFIX}<session>\`. `
    + "Each clears itself.";
}

/**
 * PURE. What the tick log says about a row whose branches `origin` already holds.
 *
 * IT STATES THE BRANCH AND ITS SHA AND CONCLUDES NOTHING, which is #2031's own "what this will NOT fix":
 * a branch on `origin` for a `ready` row means only that a branch exists. Whether it is finished work
 * awaiting a pull request, or abandoned work, is a reading of the branch -- so this must not assert the
 * row is done, and the wording is the guard against a reader inferring it from a cause that fired.
 * @param pushed the branches on `origin` that carry the row's number, with their heads
 */
export function branchesText(pushed: { branch: string; head: string; }[]): string {
  const named = pushed.map(({ branch, head }) => `\`${branch}\` at ${head.slice(0, 12)}`).join("; ");
  return `origin already holds ${pushed.length === 1 ? "a branch" : `${pushed.length} branches`} carrying `
    + `this row's number: ${named}. That is NOT a claim that the work is finished -- only that it EXISTS `
    + "and nothing on the board says so";
}

/**
 * The #2031 body of the order, for a branch with NO pull request: read it, then one of three exits.
 * @param first the name of the first branch on `origin` that carries the row's number
 */
function unpushedSentence(first: string) {
  return "READ THE BRANCH FIRST. Both of these spend NO API pool: "
    + `\`git fetch origin && git log --oneline origin/main..origin/${first}\` and `
    + `\`git diff origin/main...origin/${first}\`.\n`
    + "THEN ONE OF THREE, and this gate deliberately does not guess which: if the work is FINISHED, "
    + "open its pull request (that is the act that makes the row look claimed, and it is what was "
    + "missing); if it is ABANDONED, delete the branch on `origin` and the row goes back on offer "
    + "unchanged; if the trailing number is a COINCIDENCE rather than this row's work, rename or "
    + "delete that branch -- the match is on the name, which is all `ls-remote` can see.\n";
}

/**
 * #3010: the body of the order when the branch ALREADY HAS an open pull request. "Open its pull request" is wrong advice
 * there and "delete the branch" is worse -- it closes the PR. Measured on #2981: PR #2987 was open for 4h while the row
 * was re-offered the three exits above, and the only way to finish it, `claim --adopt`, was named nowhere.
 * `claim`'s own refusal (#2014) is unchanged: it still refuses a row whose branch is on `origin`, and `--adopt` is the exit it leaves.
 * @param args what the sentence is about
 * @param args.row the ready row
 * @param args.openPr the open pull request on its branch
 * @param args.openPr.number the pull request's number
 * @param args.openPr.branch the branch it is open from
 * @param args.openPr.holder the session that holds it, or null
 */
function openPrSentence({ row, openPr }: { row: any; openPr: { number: number; branch: string; holder: string | null; }; }) {
  const holder = openPr.holder ?? `<the session on the PR's \`${SESSION_PREFIX}\` label>`;
  return `THE WORK IS NOT UNSHIPPED: \`${openPr.branch}\` already has OPEN pull request #${openPr.number}. `
    + "DO NOT delete the branch (that closes the PR) and do not open another.\n"
    + `TO FINISH IT, take the previous holder's worktree in place, from inside it: \`pnpm run row-claim claim ${row.number} `
    + `--session=<you> --branch=${openPr.branch} --worktree=<that worktree> --adopt=${holder}\`. `
    + "A plain claim is refused for as long as the branch is on `origin` (#2014), and that refusal is right: `--adopt` is the one "
    + "claim that resumes a tree and its pull request rather than starting over.\n";
}
