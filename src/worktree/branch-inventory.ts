// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: (not a command) the PURE half of the #623 branch inventory -- classification and
/**
 * Classification and reconciliation over data somebody else fetched; `branch-inventory-report.ts` is the CLI, and it reads git and `gh`.
 * This file spawns nothing, so a test that imports it needs no token and the acceptance command runs without one.
 */
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import type { BranchFactsInput, BranchOwner, OwnerInput, ReconcileCounts, RowOfBranch, TimelineEvent } from "./branch-inventory.types.ts";

/**
 * Roles that no longer run, so a branch carrying one has no owner who can answer for it today. Such a branch is ranked below every live owner.
 */
const RETIRED_PREFIXES = new Set(["lead", "dispatcher", "pm", "measure", "marketing", "archive"]);

/**
 * THE RECONCILIATION THE ROW ASKS FOR, as a returned value rather than a sentence somebody checks.
 *
 * "The count at the end reconciles with the count at the start, or the difference is explained." Branches
 * land and are created during a sweep, so a difference is expected -- what must not happen is a total that
 * changed quietly. `balanced` is the arithmetic; `drift` is what moved between the two reads.
 *
 * TWO READS, AND THAT IS THE WHOLE POINT. `merged + unmerged === noOpenPR` inside ONE read is a PARTITION
 * check -- it says the two buckets cover the population without overlapping, which is worth printing and
 * is not reconciliation. It cannot see drift, because both numbers come from the same moment. The report
 * used to print a one-read sum under the word `reconcile` while this function had no caller at all;
 * worker-judge found it on #1273, and it is the exported-writer-with-no-caller shape made worse by output
 * that claims the missing thing was done.
 * @param start the counts at the first read
 * @param start.candidates the branches at the first read
 * @param start.noOpenPR the branches with no open pull request at the first read
 * @param start.merged the ones whose pull request merged, at the first read
 * @param start.unmerged the ones whose pull request did not merge, at the first read
 * @param end the counts at the second read
 * @param end.candidates the branches at the second read
 * @param end.noOpenPR the branches with no open pull request at the second read
 * @param end.merged the ones whose pull request merged, at the second read
 * @param end.unmerged the ones whose pull request did not merge, at the second read
 */
export function reconcile(start: ReconcileCounts, end: ReconcileCounts) {
  return {
    startBalanced: isBalanced(start),
    endBalanced: isBalanced(end),
    drift: { candidates: end.candidates - start.candidates, noOpenPR: end.noOpenPR - start.noOpenPR,
      merged: end.merged - start.merged, unmerged: end.unmerged - start.unmerged },
  };
}

/**
 * Whether the two buckets of one read cover its population: the merged and the unmerged add up to the branches with no open pull request.
 * @param counts the counts of one read
 */
const isBalanced = (counts: ReconcileCounts): boolean => counts.merged + counts.unmerged === counts.noOpenPR;

/**
 * One markdown table per owner, every branch on its own line with all four facts.
 * @param facts the branch facts to list, one per branch
 */
export function renderInventory(facts: any) {
  const lines = [];
  for (const [owner, rows] of groupByOwner(facts)) {
    lines.push(...ownerSectionLines(owner, rows));
  }
  return lines.join("\n");
}

function ownerSectionLines(owner: string, rows: ReturnType<typeof branchFacts>[]) {
  const commits = rows.reduce((n, r) => n + r.ahead, 0);
  const lines = [`### ${owner} — ${rows.length} branch(es), ${commits} commit(s) on no other ref`, "",
    "| branch | commits | last commit | row | owner known from |", "|---|---|---|---|---|"];
  const byAhead = [...rows].toSorted((a, b) => b.ahead - a.ahead);
  for (const row of byAhead) {
    lines.push(`| \`${row.branch}\` | ${row.ahead} | \`${row.lastCommit.sha}\` ${row.lastCommit.at} `
      + `| ${row.rowState} | ${row.source} |`);
  }
  lines.push("");
  return lines;
}

/**
 * The list, as the row wants to read it: grouped by owner, because the row's whole mechanism is that each
 * owner answers for their OWN branches. Unknown sorts LAST and is never omitted -- an unattributed branch
 * is exactly the one nobody will claim, so burying it at the top of a long table is how it goes unanswered.
 * The rank is the best evidence any branch of a group carries: an owner who can answer outranks a retired
 * role, which outranks nobody at all. Within a rank the biggest group comes first.
 * @param facts the branch facts to group, one per branch
 */
export function groupByOwner(facts: ReturnType<typeof branchFacts>[]) {
  const groups = new Map();
  for (const fact of facts) addToOwnerGroup(groups, fact);
  const RANK = { "row-label": 0, "claim-history": 0, "retired-role": 1, unknown: 2 };
  const rankOf = (rows: any[]) => Math.min(...rows.map((r) => (RANK as Record<string, number>)[r.source] ?? RANK.unknown));
  return [...groups]
    .toSorted((a, b) => rankOf(a[1]) - rankOf(b[1]) || b[1].length - a[1].length);
}

function addToOwnerGroup(groups: Map<string, ReturnType<typeof branchFacts>[]>, fact: ReturnType<typeof branchFacts>) {
  const key = fact.owner ?? "UNKNOWN -- nobody is recorded as owning this";
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key)?.push(fact);
}

/**
 * The four facts, for one branch. `rowState` distinguishes three things a reader will otherwise conflate:
 * a branch naming an OPEN row is live work, one naming a CLOSED row is work whose row is finished (so the
 * commits are either landed elsewhere or abandoned), and one naming NO row cannot be traced at all.
 * A trailing number may name a pull request rather than a row, and the read does not say so by itself, so
 * `isPullRequest` is GitHub's discriminator and is read before the state.
 * @param input the branch as read
 * @param input.branch the branch name
 * @param input.ahead the commits it has on no other ref
 * @param input.lastCommit its last commit, by sha and time
 * @param input.row the row its name gives, or null when none was read
 * @param input.timeline the row's timeline events, which carry its claim history
 */
export function branchFacts({ branch, ahead, lastCommit, row, timeline = [] }: BranchFactsInput) {
  const rowNumber = rowNumberFromBranch(branch);
  const rowState = rowStateOf(rowNumber, row);
  return { branch, ahead, lastCommit, rowState, ...ownerOfBranch({ branch, row, timeline }) };
}

/**
 * The state of the row a branch names, as a reader can tell the three cases apart.
 * @param rowNumber the row number the branch name gives, or null when it gives none
 * @param row the row read for that number, or null when none exists
 */
function rowStateOf(rowNumber: number | null, row: RowOfBranch | null): string {
  if (rowNumber === null) return "no row number in the name";
  if (row === null) return `#${rowNumber} does not exist`;
  if (row.isPullRequest) return `#${rowNumber} is a PULL REQUEST, not a row`;
  return `#${rowNumber} ${row.state}`;
}

/**
 * WHO OWNS THIS BRANCH, and HOW THAT WAS DECIDED -- the second half is the point.
 *
 * `source` is returned beside `owner` because these are not equally good answers: a `session:` label on
 * the row is a record somebody wrote, and a branch prefix is an inference from a naming habit. A list that
 * flattened them would read as 93 attributions when it holds two kinds of claim.
 *
 * The owner comes from the row the branch names, never from git, which records every commit under one account.
 * A pull request's labels are not a row claim, so a pull request yields no owner from its labels.
 * @param input the branch as read
 * @param input.branch the branch name
 * @param input.row the row its name gives, or null or undefined when none was read
 * @param input.timeline the row's timeline events, oldest first
 */
export function ownerOfBranch({ branch, row, timeline = [] }: OwnerInput): BranchOwner {
  const fromRow = row === null || row === undefined || row.isPullRequest ? null : sessionFromLabels(row.labels);
  if (fromRow !== null) return { owner: fromRow, source: "row-label" };
  const fromHistory = sessionFromTimeline(timeline);
  if (fromHistory !== null) return { owner: fromHistory, source: "claim-history" };
  const prefix = branch.split("/", 1)[0];
  if (RETIRED_PREFIXES.has(prefix)) return { owner: `${prefix} (retired role)`, source: "retired-role" };
  return { owner: null, source: "unknown" };
}

/**
 * The `session:<name>` label on a row, or null. A row may carry none -- that is a fact, not an error.
 * @param labels the labels on the row
 */
export function sessionFromLabels(labels: string[] = []) {
  const found = labels.find((label) => label.startsWith(SESSION_PREFIX));
  return found === undefined ? null : found.slice(SESSION_PREFIX.length);
}

/**
 * THE OWNER OF A CLOSED ROW, RECOVERED FROM THE TIMELINE -- and without this the list is mostly UNKNOWN.
 *
 * Measured while building this: of 93 branches, 64 came back unowned, and the cause is not that nobody
 * claimed them. **Closing a row STRIPS its `session:` label** (`stripClaimLabels`), so the live labels of
 * every finished row say nothing about who worked it. The claim is still on the record as a `labeled`
 * EVENT, which no close removes:
 *
 *   #119, labels today: [backlog]
 *   timeline:  labeled backlog | labeled ready | labeled in-progress | labeled session:worker-audit
 *              | unlabeled ready | unlabeled in-progress | unlabeled session:worker-audit
 *
 * THE LAST ONE ADDED WINS, because a row can change hands and the most recent claim is the live one. An
 * `unlabeled` event is deliberately NOT treated as a disowning: that is what closing does to every row, so
 * reading it as "no owner" would throw away exactly the population this is for.
 * @param timeline the row's timeline events, oldest first
 */
export function sessionFromTimeline(timeline: TimelineEvent[] = []) {
  const claims = timeline.filter((timelineEvent) => timelineEvent.event === "labeled" && (timelineEvent.label?.name ?? "").startsWith(SESSION_PREFIX));
  const last = claims.at(-1);
  return last === undefined ? null : last.label!.name.slice(SESSION_PREFIX.length);
}

/**
 * A trailing `-<digits>` is the row the branch was cut for. `null` when the name carries none.
 * @param branch the branch name
 */
export function rowNumberFromBranch(branch: string) {
  const match = /-(\d+)$/.exec(branch);
  return match === null ? null : Number(match[1]);
}
