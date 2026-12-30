/**
 * The checks for rows no cause can reach, and for closed rows that still carry a pickable or claimed label.
 */
import { CLAIM_LABEL, READY_LABEL } from "../claims/claim-labels.ts";
import { labelsToStrip } from "../close-rows-for-merged-pr/close-rows-for-merged-pr.ts";
import { BACKLOG_LABEL, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import type { LabelledIssue } from "./index.types.ts";
import type { ClosedDebrisRow } from "./reachability-and-debris.types.ts";
import { fetchAllIssues, fetchOpenIssuesChecked } from "./tracker-walk.ts";
import type { StatedIssue } from "./tracker-walk.types.ts";
import { rowName } from "./tracker-walk/audit-scope.ts";

/**
 * Reports open rows that carry neither `backlog` nor `ready`, which the gate cannot reach at all.
 * `reportLabelless` catches rows with no labels; this catches a carefully labelled row that no cause reads, so no session is ever ordered to touch it.
 * An `epic` is read on its own label, and a `meta` row is a process thread, so neither is a finding; a claimed row is reached by its owner, see `invisibleRows`.
 */
export function reportInvisibleRows() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = invisibleRows(issues);
  if (rows.length === 0) {
    reportAllRowsReachable(issues.length, reportedCount);
    return 0;
  }
  reportUnreachableRows(rows);
  process.stdout.write(`invisible rows: ${rows.length} of ${issues.length} open issue(s)\n`);
  return rows.length;
}

/**
 * The `OK` line for a read in which every open row is reachable by a cause or its owner.
 * @param checked the open issues examined
 * @param reportedCount the open issues GitHub's search index reports
 */
function reportAllRowsReachable(checked: number, reportedCount: number): void {
  process.stdout.write(`OK  ${checked} of ${reportedCount} open issue(s) checked, every one is `
    + `reachable: it carries \`${BACKLOG_LABEL}\`, \`${READY_LABEL}\`, \`epic\`, \`parked\` or \`meta\`, or it is claimed `
    + `(\`${CLAIM_LABEL}\`) and its owner is working it\n`);
}

/**
 * One `UNREACHABLE` line per row that no cause can reach.
 * @param rows the rows no cause can reach
 */
function reportUnreachableRows(rows: LabelledIssue[]): void {
  for (const { number, title, labels } of rows) {
    process.stdout.write(`UNREACHABLE  ${rowName(number)} "${title}" -- [${labels.join(", ")}] -- UNCLAIMED, and `
      + `carries neither \`${BACKLOG_LABEL}\` nor \`${READY_LABEL}\`, and \`work-gate\` reads both SERVER-SIDE by label, so no `
      + `cause can see this row and no session will ever be ordered to touch it. Add \`${BACKLOG_LABEL}\` (or `
      + `\`${READY_LABEL}\` if it is genuinely startable), or close it -- on an unclaimed row that label is what `
      + "makes a cause read it, so following this changes the row's reachability rather than only this "
      + "line\n");
  }
}

/**
 * The labels that make an unclaimed row visible to a gate cause: `backlog` and `ready` are read by the work gate, `epic` by `readEpics`, and a `meta` row is a process thread nobody is meant to promote.
 * `parked` is listed because `ceo` schedules a row parked on purpose, so it is not forgotten. `blocked` is not listed, because whether a blocked-only row is reached is a ruling this list does not make.
 */
const REACHED_BY_A_CAUSE = new Set([BACKLOG_LABEL, READY_LABEL, "epic", "meta", "parked"]);

/**
 * Pure: the open rows no cause can reach.
 * A claimed row is reached by its owner, not by a cause: the work gate's `NOT_STARTABLE` filters a claimed row out even when it carries `backlog`, so adding `backlog` to one could never make it reachable.
 * A claim whose holder has gone is handed to `reportDeadClaims`, which owns stale claims, since a label cannot say whether the session behind it is alive.
 * A row with no labels at all is `reportLabelless`'s finding and is left out here.
 * @param issues the open issues, with labels already normalised to strings
 */
export function invisibleRows(issues: LabelledIssue[] = []) {
  return issues
    .map((i) => ({ number: Number(i.number), title: String(i.title ?? ""),
      labels: (i.labels ?? []).map(String) }))
    .filter((r) => r.labels.length > 0)
    .filter((r) => !r.labels.includes(CLAIM_LABEL))
    .filter((r) => r.labels.every((n) => !REACHED_BY_A_CAUSE.has(n)));
}

/**
 * Reports open rows carrying no labels at all. Every other check here enumerates by label, so a labelless row is invisible to all of them at once, and the wording says so rather than calling it merely unlabelled.
 */
export function reportLabelless() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = labellessRows(issues);
  if (rows.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry `
      + `zero labels\n`);
    return 0;
  }
  reportLabellessRows(rows);
  return rows.length;
}

/**
 * One `NO LABELS` line per labelless row, then the count and the advice on stderr.
 * @param rows the rows that carry no label
 */
function reportLabellessRows(rows: LabelledIssue[]): void {
  for (const { number, title } of rows) {
    process.stdout.write(`NO LABELS  ${rowName(number)} "${title}" -- carries no label at all, so it is absent `
      + `from every other check in this audit, and from the Ready lane, the backlog view, the WIP count, `
      + `the dead-claim check, the hourly table and the section-backfill sweep, all of which enumerate by `
      + `label\n`);
  }
  process.stderr.write(`\n${rows.length} row(s) carry no label at all. Add at least one -- \`backlog\` is `
    + `the safe default, and which is right is a human judgement -- so they become visible to every `
    + `check that reads this tracker.\n`);
}

/**
 * Pure: which open issues carry no labels at all? Absent, not merely unclaimed or blocked: every check here reads by label, so a labelless row is invisible to all of them at once. Filing requires no label, so nothing else stops one.
 * @param openIssues the open issues to check
 */
export function labellessRows(openIssues: LabelledIssue[]): LabelledIssue[] {
  return openIssues.filter((i) => i.labels.length === 0);
}

/**
 * Reports closed rows that still carry a pickable or claimed label. It is a separate listing with its own wording, so debris is never read as a contradiction.
 * It reports only: stripping labels is `product-manager`'s act.
 * A closed row is never returned to `ready` by `decline`, which is why the claimed rows can be cleared with it; a row holding only `ready` has no claim for it to release.
 */
export function reportClosedDebris() {
  const issues = fetchAllIssues();
  const debris = closedDebris(issues);
  if (debris.length === 0) {
    process.stdout.write(`OK  no closed issue carries \`${READY_LABEL}\`, \`${CLAIM_LABEL}\` or a \`${SESSION_PREFIX}*\` label\n`);
    return 0;
  }
  reportDebrisRows(debris);
  reportDebrisSummary(debris);
  return debris.length;
}

/**
 * One `DEBRIS` line per closed row that still carries a pickable or claimed label.
 * @param debris the closed rows and their debris labels
 */
function reportDebrisRows(debris: ReturnType<typeof closedDebris>): void {
  for (const { number, title, debris: labels } of debris) {
    process.stdout.write(`DEBRIS  ${rowName(number)} "${title}" -- closed, still carries ${labels.join(", ")}\n`);
  }
}

/**
 * The stderr paragraph that counts the debris, and says which of it can be cleared with `decline`.
 * @param debris the closed rows and their debris labels
 */
function reportDebrisSummary(debris: ReturnType<typeof closedDebris>): void {
  const readyOnClosed = debris.filter((d) => d.debris.includes(READY_LABEL)).length;
  const claimedDebris = debris.filter((d) => d.debris.includes(CLAIM_LABEL));
  process.stderr.write(`\n${debris.length} closed row(s) still carry a pickable/claimed label -- nobody `
    + `will act on these, but a Ready count taken by label rather than by state is wrong by `
    + `${readyOnClosed} because of them. Stale bookkeeping, not a contradiction: ${claimedDebris.length} `
    + `still carry \`${CLAIM_LABEL}\` and can be cleared with \`node packages/agent-org/src/row-claim.ts decline <n> `
    + `--session=<whoever holds it>\` (safe here -- a closed row is never returned to \`${READY_LABEL}\`); the `
    + `rest carry only \`${READY_LABEL}\` or a stray \`${SESSION_PREFIX}\`/\`runner:\` label, which decline has no claim to `
    + `release and the tracker owner clears by hand.\n`);
}

/**
 * Pure: which closed issues still carry a label that means pickable or claimed?
 * This is a separate population from `mutexViolations`, because collapsing the two would bury the real open-row contradictions under stale bookkeeping on closed rows.
 * @param issues the open and closed issues, with their states
 */
function closedDebris(issues: StatedIssue[]): ClosedDebrisRow[] {
  const found = [];
  for (const issue of issues) {
    const debris = closedDebrisLabels(issue);
    if (debris.length > 0) found.push({ number: issue.number, title: issue.title, debris });
  }
  return found;
}

/**
 * The debris labels of one issue: none unless the issue is closed.
 * @param issue the issue, with its labels and state
 */
function closedDebrisLabels(issue: StatedIssue): string[] {
  if (issue.state !== "CLOSED") return [];
  return issue.labels.filter(isClosedDebrisLabel);
}

/**
 * A label on a closed row that means pickable or claimed. It is debris nobody will act on, not a contradiction.
 * It delegates to `labelsToStrip` for the claim labels, so there is one list of stale claim labels to drift from.
 * `runner:*` is added here and not folded into `labelsToStrip`, because `labelsToStrip` must never remove a reservation, which records who a row was reserved for.
 * @param label the label to classify
 * @returns whether the label is debris on a closed row
 */
function isClosedDebrisLabel(label: string): boolean {
  return labelsToStrip([label]).length > 0 || label.startsWith("runner:");
}
