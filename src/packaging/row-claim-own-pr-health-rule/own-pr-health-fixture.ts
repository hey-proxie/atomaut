/**
 * The fixtures the own-PR health rule's tests share: the fake world, the rows and pull requests put in it, and the head commits and disputes the review tests name.
 */
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow } from "../../plugins/fakes/code-host-rows.ts";

const unreached = (): string => { throw new Error("a run was made: the code host's rows answer from the world, not from a `gh`"); };

export type World = ReturnType<typeof fakeWorld>;

/**
 * What every lookup is given: a `run` that must not be reached, the world's own repository, and where a lookup says what it could not read.
 * @param world the fake world the lookups answer from
 * @param log receives what a lookup says it could not read, when given
 */
export const depsOf = (world: World, log?: (line: string) => void) => ({ run: unreached, repo: world.repo, ...(log === undefined ? {} : { log }) });

/** The Region a held row declares one file under. */
export const HELD_BODY = "## Region\n\n```\nscripts/held.mjs\n```\n";

/**
 * A row owed a commit: held, declaring files, no sub-rows, no PR. Each test changes ONE fact from this.
 * A closed-unmerged pull request still leaves the commit owed, because abandoning one to start a third thing is what this rule refuses.
 * The sub-row count reads GitHub's sub-issue link, which exists only where a sub-row was filed with `row-file --parent`, so a parent filed without it reads as in build.
 */
export const inBuild = { number: 989, declaresPaths: true, subIssues: 0, closingPr: undefined };

/**
 * A pull request of the world: its state is what GitHub would say of it (`MERGED` is merged, `CLOSED` was closed without merging), and it closes the rows named.
 * @param world the fake world the pull request is added to
 * @param number the pull request's number
 * @param over the fields that differ from an open pull request
 * @param over.state its state, as GitHub would report it
 * @param over.closes the rows it closes
 * @param over.files the paths it changes
 * @param over.reviewDecision the review decision GitHub reports for it
 * @param over.headRefOid the commit at its head
 */
export function pullOf(world: World, number: number, over: { state?: "OPEN" | "MERGED" | "CLOSED"; closes?: number[]; files?: string[]; reviewDecision?: string | null; headRefOid?: string } = {}): void {
  const { state = "OPEN", closes = [], ...rest } = over;
  world.pulls.set(number, { number, body: "", headRefName: `branch-${number}`, labels: [], isDraft: false, armed: false, merged: state === "MERGED", mergedAt: state === "MERGED" ? "2026-09-23T00:00:00Z" : null, createdAt: "2026-09-01T00:00:00Z", comments: [],
    ...(state === "CLOSED" ? { closedAt: "2026-09-23T00:00:00Z" } : {}), closes: closes.map((row) => ({ number: row, labels: [] })), ...rest });
}
/** The fake code host in place, and its world. */
export function fakeWorld() {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}
/**
 * A claimed row carries the claim label and `session:<name>`, which tells one session's rows from another's.
 * @param opts the row to add: the fake world it goes in, the session holding it, its issue number, and the fields that differ from a plain claimed row
 * @param opts.world the fake world the row is added to
 * @param opts.session the session holding the row
 * @param opts.number the row's issue number
 * @param opts.over the row's fields that differ from a plain claimed row
 */
export function heldRow(opts: { world: World; session: string; number: number; over?: Partial<FakeRow> }): FakeRow {
  const { world, session, number, over = {} } = opts;
  const row = fakeRow(world, number, { labels: ["in-progress", `session:${session}`], ...over });
  world.rows.set(number, row);
  return row;
}

export const REFUSED_HEAD = "6541b1ee3ca8332069db55e3144d93bbef4e6b0f";
/**
 * #2107's review health as GitHub reported it: a refusal that has outlived the head it was posted on. A pull request awaiting its reviewer or the merge queue is not work its author owes, so only a standing CHANGES_REQUESTED refuses.
 */
export const refusedPr = { number: 2107, head: REFUSED_HEAD,
  reviewDecision: "CHANGES_REQUESTED", dispute: null };

/**
 * #2083's shape: a row whose commits ARE proposed, so every existing clause of `isInBuild` clears it --
 * which is exactly why this population was invisible. Change ONE fact per test from here.
 */
export const proposedRow = { number: 2083, declaresPaths: true, subIssues: 0,
  closingPr: { state: "OPEN" as const }, openPrNumber: 2107, openPrReview: refusedPr };
/**
 * #2126 (4): THE ESCAPE, AND IT IS NOT OPTIONAL. Measured on #2105: an APPROVED from `reviewer-2` and a
 * CHANGES_REQUESTED from `reviewer` at the IDENTICAL commit `e1b8b7bc`, 57 seconds apart. Its author was
 * handed an approval and a rejection of the same code inside a minute, and walking away was close to
 * rational. A guard with no exit for a dispute converts a review disagreement into a stalled engineer,
 * which is worse than what this clause fixes.
 */
export const DISPUTED_HEAD = "e1b8b7bc58c1ed9caae9117e4f1cc787f1340eaa";
export const dispute = { head: DISPUTED_HEAD,
  approved: { state: "APPROVED", by: "reviewer-2" },
  refused: { state: "CHANGES_REQUESTED", by: "reviewer" } };
