/**
 * The checks that compare the `ready` label with the labels that contradict it: the mutex, hand claims, half-promoted rows, stranded declines and state labels.
 */
import { READY_LABEL, WAS_READY_LABEL, CLAIM_LABEL, STATE_LABELS, stateLabelFindings } from "../claims/claim-labels.ts";
import { BACKLOG_LABEL, SESSION_PREFIX, BLOCKED_LABEL } from "../project-vocabulary.ts";
import { fetchOpenIssuesChecked, rowName } from "./tracker-walk.ts";
import type { LabelledIssue } from "./tracker-walk.ts";

/**
 * The labels that mean "not actually pickable" without `ready`, so a row carrying `ready` beside one of them is a contradiction.
 * `ready` must not sit beside any of them, because a row with a completable offline half is split, not double-labelled.
 * `disputed`, `decision`, `awaiting-merge` and `blocked` each already say in their own GitHub label description that the row is not pickable.
 * `review-only` marks a row filed to solicit review or a decision, never started as work.
 * `in-progress` is checked by `handClaims` instead, because `ready` beside it names a cause and a remedy that this generic wording would not.
 * `runner:*` is not listed: a row reserved for a runner is still pickable by that runner, so reading it as a contradiction would make every reservation's remedy wrong.
 */
export const MUTEX_LABELS =
  ["fleet-gated", "disputed", "decision", "awaiting-merge", BLOCKED_LABEL, "review-only"];

/** Reports open rows that carry `ready` beside a label that means not pickable. */
export function reportMutexViolations() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const violations = mutexViolations(issues);
  if (violations.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry `
      + `\`ready\` with a not-pickable label\n`);
    return 0;
  }
  printMutexViolations(violations);
  return violations.length;
}

function printMutexViolations(violations: ReturnType<typeof mutexViolations>) {
  for (const { number, title, conflicting } of violations) {
    process.stdout.write(`VIOLATION  ${rowName(number)} "${title}" -- ready + ${conflicting.join(", ")}\n`);
  }
  process.stderr.write(`\n${violations.length} row(s) carry \`ready\` alongside a label that already means `
    + `not pickable. Remove one or the other.\n`);
}

/**
 * Pure: which open issues carry `ready` together with a label that already means "not pickable"?
 * @param issues the open issues to check
 */
function mutexViolations(issues: LabelledIssue[]): Array<{ number: number; title: string; conflicting: string[]; }> {
  const violations = [];
  for (const { number, title, labels } of issues) {
    const conflicting = conflictingMutexLabels(labels);
    if (conflicting.length > 0) violations.push({ number, title, conflicting });
  }
  return violations;
}

function conflictingMutexLabels(labels: string[]): string[] {
  return labels.includes(READY_LABEL) ? MUTEX_LABELS.filter((label) => labels.includes(label)) : [];
}

/**
 * What `ready` beside `in-progress` can still be, each with its own remedy, because `handClaims` reads only the labels and two causes leave the same ones.
 * The second cause is inferred, not measured: a decline's one combined edit can half-apply, and then nobody works the row, so routing a claim through `row-claim.ts` would be wrong.
 */
const HAND_CLAIM_CAUSES = [
  { cause: "a claim made by hand (a label applied outside row-claim.ts)",
    remedy: "route the claim through row-claim.ts: `row-claim.ts decline <n> --session=<holder>`, then "
      + "claim or dispatch it properly" },
  { cause: `a \`decline\` whose one combined edit half-applied (\`${READY_LABEL}\` came back, \`${CLAIM_LABEL}\` did not go)`,
    remedy: "the holder has released it and nobody works it: `row-claim.ts decline <n> --session=<holder>` "
      + "again finishes the release; do not re-claim on its behalf" },
];

/**
 * Reports rows carrying `ready` beside `in-progress`, which a completed claim through `row-claim.ts` does not leave behind.
 * It is named apart from `reportMutexViolations` because its fix is never to remove one of the two labels, and the remedy depends on which cause left the pair.
 */
export function reportHandClaims() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const claims = handClaims(issues);
  if (claims.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry `
      + `ready + in-progress together -- the state a claim made outside row-claim.ts leaves\n`);
    return 0;
  }
  printHandClaims(claims);
  return claims.length;
}

function printHandClaims(claims: ReturnType<typeof handClaims>) {
  for (const claim of claims) process.stdout.write(handClaimFinding(claim));
  process.stderr.write(`\n${claims.length} row(s) carry \`ready\` beside \`in-progress\`. The remedy depends on `
    + `the cause -- see each line; \`row-claim.ts decline <n> --session=<holder>\` is the release in both.\n`);
}

/**
 * The finding for one `ready` beside `in-progress` row, naming every remaining cause and its remedy.
 * Pure, so a test can read the sentence.
 * @param given the row and its holders
 * @param given.number the row's issue number
 * @param given.title the row's title
 * @param given.sessions the `session:` labels that hold the row
 */
function handClaimFinding({ number, title, sessions }: { number: number; title: string; sessions: string[]; }): string {
  const who = sessions.length > 0 ? sessions.join(", ") : "an unknown session";
  const causes = HAND_CLAIM_CAUSES.map(({ cause, remedy }, i) => `(${i + 1}) ${cause} -- ${remedy}`).join("; ");
  return `HAND CLAIM  ${rowName(number)} "${title}" -- \`ready\` and \`in-progress\` together, held by ${who}. A claim `
    + `through row-claim.ts does not leave this pair (its label write is one request, #2151), so it is one of: `
    + `${causes}\n`;
}

/**
 * Pure: which open issues carry both `ready` and `in-progress`?
 * A row claimed through `row-claim.ts` never reaches this filter, because the claim removes `ready` in the same request that sets `in-progress`.
 * @param issues the open issues to check
 */
function handClaims(issues: LabelledIssue[]): Array<{ number: number; title: string; sessions: string[]; }> {
  const claims = [];
  for (const { number, title, labels } of issues) {
    if (labels.includes(READY_LABEL) && labels.includes(CLAIM_LABEL)) claims.push({ number, title, sessions: labels.filter((label) => label.startsWith(SESSION_PREFIX)) });
  }
  return claims;
}

/**
 * Reports every open row that carries both board labels, naming the rows.
 * This is the opposite defect to `reportInvisibleRows`, and a promotion that writes its labels partially must be caught by a check as well as by the act.
 */
export function reportBothBoardLabels() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = bothBoardLabels(issues);
  if (rows.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry both `
      + `\`${BACKLOG_LABEL}\` and \`${READY_LABEL}\`\n`);
    return 0;
  }
  printBothBoardLabels(rows);
  return rows.length;
}

function printBothBoardLabels(rows: ReturnType<typeof bothBoardLabels>) {
  for (const { number, title, labels } of rows) {
    process.stdout.write(`HALF-PROMOTED  ${rowName(number)} "${title}" -- [${labels.join(", ")}] -- carries BOTH `
      + `\`${BACKLOG_LABEL}\` and \`${READY_LABEL}\`. It is not hidden -- \`${BACKLOG_LABEL}\` is not in `
      + `work-gate's NOT_PICKABLE, so the row is still offered -- but \`readPromotableRows\` reads `
      + `\`--label ${BACKLOG_LABEL}\` server-side and excludes neither \`${READY_LABEL}\` nor anything `
      + `derived from it, so this row is counted as promotable stock WHILE ALSO BEING READY and the `
      + `backlog reads deeper than it is\n`);
  }
  warnBothBoardLabels(rows.length);
}

function warnBothBoardLabels(count: number) {
  process.stderr.write(`\n${count} row(s) were promoted without the \`${BACKLOG_LABEL}\` label being `
    + `removed. Remove \`${BACKLOG_LABEL}\` -- never \`${READY_LABEL}\`: the promotion is the later, `
    + `deliberate act. Then promote through the one act that writes all three together, which cannot leave `
    + `this state: \`node packages/agent-org/src/row-file.ts --promote=<n> --session=<you>\`.\n`);
}

/**
 * Open rows that carry both `backlog` and `ready`, the state a hand promotion leaves behind.
 * The row is still offered, because `backlog` is not a not-pickable label, but it is counted as promotable backlog as well as ready, which skews the ready-queue and unpromoted-backlog judgments.
 * It is not in `MUTEX_LABELS`, because the remedy differs: the promotion is a later, deliberate act, so `backlog` is removed, never `ready`.
 * The source-side fix is `row-file.ts --promote`, which sets the whole label list in one request, so it cannot leave this state; this check reports promotions that happened some other way.
 * @param issues the open issues to check
 */
function bothBoardLabels(issues: LabelledIssue[]): Array<{ number: number; title: string; labels: string[]; }> {
  return (issues ?? [])
    .map((i) => ({ number: Number(i.number), title: String(i.title ?? ""),
      labels: (i.labels ?? []).map((label) => String(label)) }))
    .filter((r) => r.labels.includes(BACKLOG_LABEL) && r.labels.includes(READY_LABEL));
}

/**
 * Reports open rows that are in no state label, or in more than one. A row can carry other labels and still have no state, so this asks the state question of every row.
 * The rule is `stateLabelFindings`, shared with the org-health tick.
 * @returns how many rows are not in exactly one state
 */
export function reportStateLabels(): number {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const findings = stateLabelFindings(issues);
  if (findings.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, each carries exactly one of ${STATE_LABELS.join(", ")}\n`);
    return 0;
  }
  printStateLabelFindings({ findings, issues, reportedCount });
  return findings.length;
}

function printStateLabelFindings({ findings, issues, reportedCount }: { findings: ReturnType<typeof stateLabelFindings>; issues: LabelledIssue[]; reportedCount: number; }) {
  const titles = new Map(issues.map((i) => [i.number, i.title]));
  for (const { number, labels, kind } of findings) {
    const head = kind === "NONE" ? `NO STATE LABEL  ${rowName(number)}` : `TWO STATE LABELS  ${rowName(number)}  ${labels.join(", ")}`;
    process.stdout.write(`${head} "${titles.get(number) ?? ""}" -- ${kind === "NONE"
      ? "it is absent from the Ready lane, the claim pool and every label-keyed count"
      : `each reader resolves two states its own way, and \`parked\` and \`epic\` REPLACE \`${BACKLOG_LABEL}\` rather than sit beside it`}\n`);
  }
  process.stderr.write(`\n${findings.length} of ${issues.length} open row(s) (GitHub reports ${reportedCount}) are not in exactly one of `
    + `${STATE_LABELS.join(", ")}. Promoting or migrating them is \`product-manager\`'s, by hand with the reason recorded -- never this tool's.\n`);
}

/** Reports open rows that a decline should have restored to `ready`, and did not. */
export function reportStrandedByIncompleteDecline() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const stranded = strandedByIncompleteDecline(issues);
  if (stranded.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none are `
      + "stranded by an incomplete decline\n");
    return 0;
  }
  printStrandedRows(stranded);
  return stranded.length;
}

function printStrandedRows(stranded: LabelledIssue[]) {
  for (const { number, title } of stranded) {
    process.stdout.write(`STRANDED  ${rowName(number)} "${title}" -- was ready before a claim, declined, `
      + `never restored to \`ready\`\n`);
  }
  process.stderr.write(`\n${stranded.length} row(s) were ready, got claimed and correctly declined, and `
    + "the restore did not happen -- invisible to the Ready queue. See #449.\n");
}

/**
 * A row that should be `ready` and is not. No other check can see it, since an absent label has nothing to conflict with.
 * `WAS_READY_LABEL` is the marker: `declineRow` is its only writer and removes it in the same edit that restores `ready` or adds `blocked`, so a row matching here is a restore that failed or a hand edit.
 * @param issues the open issues to check
 */
function strandedByIncompleteDecline(issues: LabelledIssue[]): LabelledIssue[] {
  return issues.filter((issue) =>
    issue.labels.includes(WAS_READY_LABEL)
    && !issue.labels.includes(READY_LABEL)
    && !issue.labels.includes(CLAIM_LABEL));
}
