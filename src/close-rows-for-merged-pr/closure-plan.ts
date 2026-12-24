import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { answersOwedBy } from "../holds/waiting-condition.ts";

/** Whose word a closure is made on: GitHub's own resolution, the body's `Closes #N` lines (#2822), or a `Closes: none` that names its own row (agent-org#750). */
export type ClosureBasis = "github" | "body" | "closes-none";

/** `owner/repo#7` or a bare `#7` in a reason; a bare one is the pull request's own repository's. NOT `a11ign#7`: an owner alone is no repository. */
const ROW_REFERENCE = /(?<![A-Za-z0-9_./-])(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)\b/g;

export type ClosesNonePlan =
  | { kind: "none" }
  | { kind: "unclaimed"; number: number; reason: string }
  | { kind: "pull-request"; number: number; reason: string }
  | { kind: "plan"; plan: ReturnType<typeof closurePlan> & { unreadable?: number[]; }; leftover: { number: number; reason: string; }; unreadable: number[]; };

/**
 * #2822: WHICH PLAN A MERGED PR GETS, AND ON WHOSE WORD. GitHub's answer wins whenever it is non-empty -- so the
 * fallback never fires beside a resolved row, and never double-closes one. Only when GitHub resolved NOTHING
 * does the body's own `Closes` lines become the plan, tagged `basis: "body"` so the closure says so. A declared
 * number that cannot be read is returned in `unreadable` and never planned: it is named, not skipped.
 * @param given the merged pull request's closing rows, merge instant and body
 * @param given.issues the rows GitHub resolved as closing references
 * @param given.prMergedAt when the pull request merged, `null` when it did not
 * @param given.prBody the pull request's body
 * @param lookupRow reads one declared row, `null` when it cannot be read
 * @returns the plan, its basis, the declared rows and the unreadable ones
 */
export function planForMergedPr({ issues, prMergedAt, prBody }: {
        issues: { number: number; state: string; labels?: string[]; reopenedAt?: string | null; }[];
        prMergedAt: string | null; prBody: string;
    }, lookupRow: (n: number) => { number: number; state: string; labels: string[]; reopenedAt: string | null; } | null): {
    plan: ReturnType<typeof closurePlan> & { unreadable?: number[]; }; basis: "github" | "body";
    declared: number[]; unreadable: number[];
} {
  const fromGitHub = closurePlan(issues, { prMergedAt });
  const declared = fromGitHub.none ? declaredRowsFromBody(prBody) : [];
  if (declared.length === 0) return { plan: fromGitHub, basis: "github", declared, unreadable: [] };
  return planFromBody({ prMergedAt, declared, lookupRow });
}

function planFromBody({ prMergedAt, declared, lookupRow }: { prMergedAt: string | null; declared: number[]; lookupRow: (n: number) => { number: number; state: string; labels: string[]; reopenedAt: string | null; } | null; }): { plan: ReturnType<typeof closurePlan> & { unreadable?: number[]; }; basis: "body"; declared: number[]; unreadable: number[]; } {
  const rows = declared.map((n) => ({ n, row: lookupRow(n) }));
  const readable = rows.flatMap(({ row }) => (row === null ? [] : [row]));
  const unreadable = rows.filter(({ row }) => row === null).map(({ n }) => n);
  return { plan: { ...closurePlan(readable, { prMergedAt }), unreadable }, basis: "body", declared, unreadable };
}

/**
 * #2822: THE ROWS A MERGED PR'S BODY DECLARES, for the one case where GitHub resolved none. LINE-ANCHORED and
 * deliberately STRICTER than `extractClosesDeclaration`, which this file cannot import (`acceptance-commands.ts`
 * pulls `region-paths.ts` and more behind it, and this job runs with `actions/checkout` and nothing else):
 * that parser reads `closes #494` mid-sentence, and a closer acting on a prose mention would close a row the
 * author only talked about (#549). Here a row is declared only by a LINE that starts with `Closes` (or `Closes:`)
 * and then `#N`, `#N, #M` or `#N and #M`. Text after the list is ignored, as the real parser ignores it, EXCEPT
 * a tail the real parser calls MALFORMED (`Closes #7, a11ign#8`): such a line closes nothing here, because a
 * half-read list closes fewer rows than the author named, silently. A repository-qualified reference
 * (`Closes owner/repo#7`) is not a row of THIS repository and is never closed from here.
 * `close-rows-on-merge.test.ts` pins this against `extractClosesDeclaration` on the same fixtures, so the two
 * cannot drift.
 * @param body the pull request's body
 * @returns distinct, in the order written
 */
export function declaredRowsFromBody(body: string | null | undefined): number[] {
  const numbers = (body ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^\s*closes:?\s*(#\d+(?:\s*(?:,|and)\s*#\d+)*)(.*)$/i.exec(line);
    if (!match || /^\s*(?:,|and)\s*[A-Za-z0-9_./-]*#/i.test(match[2])) return [];
    return [...match[1].matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  });
  return [...new Set(numbers)];
}

/**
 * WHAT TO DO WITH EACH ROW THE MERGED PR DECLARED -- the whole decision, as one pure function.
 *
 * Separated from the API calls so the four outcomes can be driven directly. A job whose reporting is
 * only exercised through a live merge is one whose reporting is never exercised.
 *
 * #776/#791: `already`'s labels travel too, for the identical reason `close`'s do -- see this file's own
 * header ("GitHub can close a row NATIVELY, before this script ever runs") for why a row here still needs
 * its claim stripped.
 *
 * #1877: `skip` IS THE FOURTH BUCKET, next to `close`/`already`/`none`. `state === "OPEN"` alone cannot
 * tell a row nobody has looked at since the merge from one a session read and reopened for a reason
 * written on the row -- measured on #1865: `orchestrator` reopened it at 01:12:43Z with that reasoning,
 * and the sweep re-closed it at 01:32:26Z citing only the same merged-PR fact the reopen had already
 * answered. `reopenedAt` (the issue's own last `ReopenedEvent`, off the timeline GitHub itself keeps)
 * compared against `prMergedAt` answers, mechanically, "was this reopen AFTER the PR that would otherwise
 * close it" -- the read `close-rows-sweep re-closes a row reopened for a documented reason` (#1877) says
 * `closurePlan` never took. A row with no `ReopenedEvent`, or one that predates the merge (the ordinary
 * never-closed-yet row this function has always handled), is unaffected and still closes exactly as before.
 *
 * #2202: `owed` IS NOT A BUCKET. It cuts ACROSS `close` and `already` and names, for every row that leaves the
 * open population carrying `answer:<session>`, the row AND the session that owes the answer. The close
 * cannot be prevented (`Closes #N` often closes the row natively before this script runs) and must not
 * be, so the one thing this can do is stop the close being SILENT: `readOpenRows` is `--state open`, so a
 * closed row stops waking the session that owes it, and nothing said the wake had stopped. Measured
 * 2026-09-22 on #1936, #1970 and #2034 (`docs/operational-lessons.md`). A `skip` row is not in it: it is
 * OPEN again, so the gate still reads it. An ordinary row is not in it either -- `owed` empty is the
 * normal reading, and `close-rows-on-merge.test.ts` pairs it with a row that IS owed.
 *
 * @param issues  as GitHub resolved them
 * @param [ctx] the PR's own merge time, to weigh a reopen against
 * @param ctx.prMergedAt `reopenedAt` (the issue's own last `ReopenedEvent`, off the timeline GitHub itself keeps) compared against `prMergedAt` answers, mechanically, "was this reopen AFTER the PR that would otherwise close it" -- the read `close-rows-sweep re-closes a row reopened for a documented reason` (#1877) says `closurePlan` never took.
 * @returns
 */
export function closurePlan(issues: { number: number; state: string; labels?: string[]; reopenedAt?: string | null; }[], { prMergedAt = null }: { prMergedAt?: string | null; } = {}): {
    close: { number: number; labels: string[]; }[]; already: { number: number; labels: string[]; }[];
    skip: { number: number; labels: string[]; }[]; none: boolean;
    owed: { number: number; session: string; }[];
} {
  const reopenedAfterMerge = (i: { reopenedAt?: string | null; }) => reopenedAfter(i, prMergedAt);
  const open = issues.filter((i) => i.state === "OPEN");
  const skip = open.filter(reopenedAfterMerge).map(labelledRow);
  const close = open.filter((i) => !reopenedAfterMerge(i)).map(labelledRow);
  const already = issues.filter((i) => i.state !== "OPEN").map(labelledRow);
  return { close, already, skip, none: issues.length === 0, owed: owedOf([...close, ...already]) };
}

function reopenedAfter(i: { reopenedAt?: string | null; }, prMergedAt: string | null): boolean {
  return prMergedAt !== null && i.reopenedAt !== null && i.reopenedAt !== undefined && Date.parse(i.reopenedAt) > Date.parse(prMergedAt);
}

function labelledRow(i: { number: number; labels?: string[]; }): { number: number; labels: string[]; } {
  return { number: i.number, labels: i.labels ?? [] };
}

function owedOf(rows: { number: number; labels: string[]; }[]): { number: number; session: string; }[] {
  return rows.flatMap((row) => answersOwedBy(row).map((session) => ({ number: row.number, session })));
}

/**
 * agent-org#750: WHAT A MERGED PR'S `Closes: none` OWN-ROW DECLARATION CLOSES. `none` when it names no row of its own (the control: docs and tests are untouched). The row is
 * then READ and weighed as every declared row is: a row nobody holds (open, no claim label) is `unclaimed` and left, a row that cannot be read is named `unreadable` and not
 * closed ("could not read" is never "closed"), a row reopened after this merge is `skip`, and a row already closed is `already` (its verify row is still owed, and idempotent).
 * A number that is no row because it is a PULL REQUEST (A11-539) is `pull-request`: named and skipped, never unreadable. `lookupRow` reads the row; `isPullRequest` is asked only after it found none, and a number that is
 * neither an issue nor a pull request stays unreadable.
 * Called only when GitHub resolved nothing and the body names no `Closes #N`: GitHub's answer and the body's own list both outrank it.
 * @param given the merged pull request's facts: when it merged, its body and branch, and its repositories
 * @param given.prMergedAt when the pull request merged, `null` when it did not
 * @param given.prBody the pull request's body
 * @param given.headRefName the branch the pull request was built from
 * @param given.prRepo the repository the pull request is in
 * @param given.rowsRepo the repository whose rows are closed
 * @param lookupRow reads one row, `null` when it cannot be read
 * @param isPullRequest whether the number is a pull request, asked only when no row is found
 * @returns what the `Closes: none` leads to: no row, an unclaimed row, a pull request, or a plan
 */
export function planClosesNone({ prMergedAt, prBody, headRefName, prRepo, rowsRepo }: {
  prMergedAt: string | null; prBody: string | null | undefined; headRefName: string | null | undefined; prRepo: string; rowsRepo: string;
}, lookupRow: (n: number) => { number: number; state: string; labels: string[]; reopenedAt: string | null; } | null,
isPullRequest: (n: number) => boolean = () => false): ClosesNonePlan {
  const leftover = closesNoneOwnRow({ body: prBody, headRefName, prRepo, rowsRepo });
  if (leftover === null) return { kind: "none" };
  const row = lookupRow(leftover.number);
  if (row === null && isPullRequest(leftover.number)) return { kind: "pull-request", ...leftover };
  if (row === null) return { kind: "plan", plan: { ...closurePlan([], { prMergedAt }), none: false, unreadable: [leftover.number] }, leftover, unreadable: [leftover.number] };
  if (row.state === "OPEN" && !row.labels.includes(CLAIM_LABEL)) return { kind: "unclaimed", ...leftover };
  return { kind: "plan", plan: closurePlan([row], { prMergedAt }), leftover, unreadable: [] };
}

/**
 * agent-org#750: THE ROW A `Closes: none` NAMES AS ITS OWN. A LINE that starts with `Closes: none`, with a reason, that names (as `#N` or `owner/repo#N`) the row the PR's
 * branch ends in (`rowNumberFromBranch`): the two together, never either alone. The branch alone is #2036's hint and is common on a PR that finishes nothing; the reason alone
 * names a row in prose (`follows #99`) that this PR was not built for. Line-anchored like `declaredRowsFromBody`, for its reason (#549: a prose mention is not a declaration).
 * A reference counts only when it resolves to `rowsRepo`, the repository whose rows this run closes: a bare `#N` is `prRepo`'s (#2995).
 * @param given the body, the branch the pull request was built from, and the two repositories
 * @param given.body the pull request's body
 * @param given.headRefName the branch the pull request was built from
 * @param given.prRepo the repository the pull request is in
 * @param given.rowsRepo the repository whose rows are closed
 * @returns the row and the reason, or `null` when no line names the branch's row
 */
export function closesNoneOwnRow({ body, headRefName, prRepo, rowsRepo }: { body: string | null | undefined; headRefName: string | null | undefined; prRepo: string; rowsRepo: string; }): { number: number; reason: string; } | null {
  const own = rowNumberFromBranch(headRefName);
  if (own === null) return null;
  for (const line of (body ?? "").split(/\r?\n/)) {
    const reason = closesNoneReasonOf(line);
    if (reason !== null && namesOwnRow({ reason, own, prRepo, rowsRepo })) return { number: own, reason };
  }
  return null;
}

function closesNoneReasonOf(line: string): string | null {
  const match = /^\s*closes:\s*none\b(.*)$/i.exec(line);
  if (!match) return null;
  const reason = match[1].replace(/^[\s:\u2014\u2013-]+/, "").trim();
  return reason === "" ? null : reason;
}

function namesOwnRow({ reason, own, prRepo, rowsRepo }: { reason: string; own: number; prRepo: string; rowsRepo: string; }): boolean {
  return [...reason.matchAll(ROW_REFERENCE)].some((ref) => Number(ref[2]) === own && (ref[1] ?? prRepo).toLowerCase() === rowsRepo.toLowerCase());
}

/**
 * #2036: THE ROW A MERGED PR WAS BUILT FOR, READ OFF ITS BRANCH NAME. `agent/worktree-prune-unit-2000`
 * names row #2000; `agent/rstest-spike` names none. A trailing `-<digits>` is this repo's own branch
 * convention (`row-claim.ts` writes it), and the number is a HINT, never a closing reference -- the
 * caller confirms the row is real, open and claimed before it says anything.
 * @param headRefName the branch the pull request was built from
 * @returns the row number the branch ends in, or `null`
 */
export function rowNumberFromBranch(headRefName: string | null | undefined): number | null {
  const match = /-(\d+)$/.exec((headRefName ?? "").trim());
  return match ? Number(match[1]) : null;
}
