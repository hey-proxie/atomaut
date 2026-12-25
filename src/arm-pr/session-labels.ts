import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { roleBriefPath } from "../project/project-roles.ts";
import { isLiveSession, LIVE_SESSIONS, SPARE_FAMILIES, RETIRED_SESSIONS } from "./session-roster.ts";
import { closedRowReferences } from "./closed-rows.ts";
import { reads } from "./code-host-reads.ts";
import type { Run } from "./code-host-reads.types.ts";

/**
 * IMPURE: reads the label set of every row this PR closes and, in the SAME act as arming, puts each
 * row's `session:*` label(s) on the PR. `--add-label` is idempotent (`row-claim.ts`'s own convention:
 * this needs no special case for a label already present), so re-arming an already-labelled PR calls
 * this again harmlessly rather than churning anything.
 *
 * A row this can't read, or that carries no session label, leaves the PR unlabelled for that row --
 * #725's stated gap, not a bug here: a PR opened without arming, or a row claimed after the PR opens,
 * still carries nothing, because the arm path is the only place the information and the action
 * coincide.
 *
 * A retired or unknown label refuses the whole labelling, not only itself: a partial arm is a state nobody can tell from a complete one, and a retired label on a merged PR would be a claim no live session can answer for. The refusal is returned, never set as `process.exitCode` here, since a library function must not fail its caller's process.
 * @param args the pull request, its repo, body and runner
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.prBody the PR's body, or null or undefined
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 * @returns `refused` when a RETIRED session label stopped the arm (#1000)
 */
export function labelArmedPr({ number, repo, prBody, run }: { number: string; repo: string; prBody: string | null | undefined; run?: Run; }): { refused: boolean; } {
  const rows = closedRowReferences(prBody, repo);
  if (rows.length === 0) return { refused: false };
  const sessionLabels = sessionLabelsForArm(rows.map((row) => labelsOfRowOrNone(row, run)));
  if (sessionLabels.length === 0) return { refused: false };
  const notLive = unknownSessionLabels(sessionLabels);
  if (notLive.length > 0) return refuseUnknownLabels(number, notLive);
  reads.addLabelsToPull({ repo, number, labels: sessionLabels, run });
  console.log(`arm-pr: labelled #${number} with ${sessionLabels.join(", ")} from row #${rows.map((row) => row.number).join(", #")}`);
  return { refused: false };
}

function labelsOfRowOrNone(row: { repo: string; number: number; }, run?: Run): string[] {
  try {
    return readRowLabels(row, run);
  } catch (cause) {
    console.error(`arm-pr: could not read row #${row.number}'s labels -- leaving the PR unlabelled `
      + `for it: ${(cause as Error).message}`);
    return [];
  }
}

function refuseUnknownLabels(number: string, notLive: { label: string; retired: boolean; }[]): { refused: boolean; } {
  const why = notLive.map(unknownLabelSentence).join("; ");
  console.error(`arm-pr: REFUSING to label #${number} -- ${why}.\n`
    + `  The ${LIVE_SESSIONS.length} live sessions (${roleBriefPath("sessions.json").relative}) are ${LIVE_SESSIONS.join(", ")}`
    + `${SPARE_FAMILIES.map(({ prefix, from }) => `, and every ${prefix}<n> for n from ${from}`).join("")}.\n`
    + `  Fix the ROW's own label first: \`gh issue edit <row> --remove-label ${notLive[0].label} `
    + "--add-label session:<a live session>`, then re-run this.");
  return { refused: true };
}

function unknownLabelSentence({ label, retired }: { label: string; retired: boolean; }): string {
  return retired
    ? `${label} is RETIRED (#913, the Org Reset of 2026-09-10) -- the label still exists because merged `
      + "PRs carry it as attribution, but nothing new may be given it"
    : `${label} is not a session this repository knows`;
}

/**
 * Pure: which of these labels name a session that is not live, AND WHICH KIND OF NOT-LIVE -- retired by
 * #913, or unknown to this repository at all. **Named, never dropped**: a silent drop and a correct run
 * produce identical output, which is the failure shape this repository has the longest record of.
 *
 * THE TWO CASES NEED DIFFERENT SENTENCES, and getting that wrong was worker-capture's second finding on
 * #1020. Filtering on "not in LIVE_SESSIONS" alone refuses all three of `session:dispatcher`,
 * `session:worker-captur` (a typo) and `session:brand-new-role` -- correct, because failing closed is
 * right -- but told all three they were RETIRED BY THE ORG RESET, which is false about a typo and about a
 * session created next week, and sends that reader to a row with nothing to do with their problem.
 * Consulting `RETIRED_SESSIONS` also makes that export load-bearing rather than decorative, which is what
 * stops it drifting.
 * @param sessionLabels the session labels to check
 * @returns the labels that name no live session, each with whether it is retired
 */
export function unknownSessionLabels(sessionLabels: string[]): { label: string; retired: boolean; }[] {
  return sessionLabels
    .filter((label) => !isLiveSession(label.slice(SESSION_PREFIX.length)))
    .map((label) => ({ label, retired: RETIRED_SESSIONS.includes(label.slice(SESSION_PREFIX.length)) }));
}

/**
 * Pure: given the `session:*` labels of every row this PR closes (one label-array per row, in
 * `closedRowNumbers` order), which labels should the PR carry? A row that carries none contributes
 * nothing -- an absent claim on the row must not become an invented one on the PR (#725's own ruling:
 * a row with no session label is unclaimed whoever filed it).
 * @param rowLabelLists the labels of each closed row, one array per row
 */
export function sessionLabelsForArm(rowLabelLists: string[][]): string[] {
  return [...new Set(rowLabelLists.flatMap(sessionLabelsOf))];
}

/**
 * Pure: the `session:*` labels ONE row carries -- zero, one, or (rare, two rows in one PR) more.
 * @param rowLabels the labels one row carries
 */
export function sessionLabelsOf(rowLabels: string[]): string[] {
  return rowLabels.filter((label) => label.startsWith(SESSION_PREFIX));
}

/**
 * #4426: THE LABELS OF ONE CLOSED ROW, READ FROM THE REPOSITORY THE ROW LIVES IN. `closedRowReferences` already names that
 * repository (`Closes a11ign/a11ign#4386` on an agent-org PR is a row in the project's tracker), and reading it from the PR's
 * own repo answered "Could not resolve to an issue" and left the PR without the row's session label (found arming agent-org#444).
 * Throws when the read fails; each caller decides what an unreadable row means.
 * @param row the closed row
 * @param row.repo the repository the row lives in
 * @param row.number the row's number
 * @param run the caller's `gh` runner, or absent when the code host runs it
 */
function readRowLabels(row: { repo: string; number: number; }, run?: Run): string[] {
  return reads.labelsOfRow({ repo: row.repo, number: row.number, run });
}

/**
 * #1478: the session labels the failed labelling was trying to apply, for the message only. A second read of the rows,
 * which can itself fail, so it says so rather than guessing a label.
 * @param args the pull request's repo and body, and the runner
 * @param args.repo the repository
 * @param args.prBody the PR's body, or null
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 */
export function labelsWanted({ repo, prBody, run }: { repo: string; prBody: string | null; run?: Run; }): { labels: string[]; text: string; } {
  try {
    return wantedFromRows(closedRowReferences(prBody, repo).map((row) => readRowLabels(row, run)));
  } catch (cause) {
    return { labels: [], text: `(could not re-read the rows' labels: ${(cause as Error).message})` };
  }
}

function wantedFromRows(lists: string[][]): { labels: string[]; text: string; } {
  const labels = sessionLabelsForArm(lists);
  return { labels, text: labels.length > 0 ? labels.join(", ") : "(none were wanted)" };
}
