#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: audit the tracker's ready label for contradictions, debris, and rows absent from the board `ready` MUST BE MUTUALLY EXCLUSIVE WITH EVERY LABEL THAT ALREADY MEANS "NOT ACTUALLY PICKABLE".
/**
 * Imports stay relative, not package specifiers: this file is reachable from a pre-install entry, where a package's `dist/` is not built and the import dies with ERR_MODULE_NOT_FOUND.
 * Every GitHub read goes through the code host's operations, never a direct `gh` call.
 * Labels and vocabulary come from the module that owns them and are never restated here, because two copies of one fact drifted.
 * `labelsToStrip` is imported for its pure decision only, and `close-rows-for-merged-pr.ts` must never import this file back, or the two form a cycle.
 * `READY_LABEL` and `WAS_READY_LABEL` are imported and then exported in two statements, because a bare re-export would not create the local names this file's code uses.
 * This file reports label debris and never strips it: the tracker's labels are `product-manager`'s to change, by hand.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { realpathSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { proseBlockers } from "./waiting-condition.ts";
import { umbrellaEdge } from "./wait-condition.ts";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { REPO } from "./project-identity.ts";
import { HOME_CHECKOUT, homeProjectDeclaration } from "./project-config.ts";
import { fetchBoardItems, PROJECT_NUMBER } from "./board-snapshot.ts";
import { fetchClosedRowEvents, unattributableClosedRows, reportableUnattributable, attributionFor,
  fetchClosingPullRequest, PROVENANCE_REQUIRED_FROM } from "./claims/claim-provenance.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { READY_LABEL, WAS_READY_LABEL, CLAIM_LABEL, STATE_LABELS, stateLabelFindings } from "./claims/claim-labels.ts";
import { rows as hostRows } from "./plugins/rows.ts";
import type { ListedIssue, ListedIssueField, ListedPullField } from "./plugins/contracts/code-host-rows-audit.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { readRowsByLabel } from "./ticket-port/rows-by-label.ts";
import { asListJson } from "./ticket-port/rows-since.ts";
import { labelsToStrip } from "./close-rows-for-merged-pr.ts";
import { OUT_OF_RELEASE_LABEL } from "./board-data.ts";
import { REQUIRED_FIELDS, missingTemplateFields, templateFieldsReason } from "./row-claim/template-fields-rule.ts";
import { BACKLOG_LABEL, SESSION_PREFIX, BLOCKED_LABEL, OUT_OF_RELEASE_MILESTONE } from "./project-vocabulary.ts";

export { READY_LABEL, WAS_READY_LABEL };

/**
 * The Project Status option that says the same thing as the `ready` label, the name `row-file.ts` writes on a promotion.
 * It is restated rather than imported, because `row-file.ts` runs an act on import; this only has to match what the board offers.
 */
const READY_STATUS = "Ready";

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

type LabelledIssue = { number: number, title: string, labels: string[] };

/**
 * Runs `git`, and only git (`branchAges`); the GitHub reads go through the code host, with `ghRun`.
 * @param cmd the program to run
 * @param args its arguments
 */
const defaultRun: (cmd: string, args: string[]) => string = (cmd, args): string => execFileSync(cmd, args, { encoding: "utf8", env: sandboxGitEnv() });

/** The code host's runner for every GitHub read of this file, built when a read is made. */
const ghRun = (): RowsRun => hostRows().runnerWith({ withoutGitEnv: true });

/**
 * The tracker the checks are about, and the code repository its pull requests are read from.
 * A module-level scope and not a parameter on every reader, because the checks are zero-argument closures in `CHECKS`; with no scope set, the readers use `REPO`.
 */
type AuditScope = { key: string, repo: string, codeRepo: string };
let activeScope: AuditScope | null = null;

/** The repository the active tracker's issues are read from. */
const trackerRepo = (): string => activeScope?.repo ?? REPO;

/** The repository the active tracker's pull requests are read from. */
const codeRepo = (): string => activeScope?.codeRepo ?? REPO;

/**
 * A row as a reader of two trackers must name it: `#7` for the primary project's, `agent-org#7` for a keyed tracker's, because both trackers have a row 7.
 * @param number the row's issue number
 * @returns the row's name for the active tracker
 */
const rowName = (number: number): string => (activeScope === null || activeScope.key === "" ? `#${number}` : `${activeScope.key}#${number}`);

/**
 * The most this walk will ask for before refusing to call a full page a total. A ceiling rather than a cap: reaching it is reported as a lower bound, never as an answer.
 */
const MAX_ISSUE_FETCH = 8000;

/**
 * Where a walk starts asking. Only a short page ends the walk, so this number changes the cost of the walk, never its answer.
 */
const FIRST_ASK = 500;

/**
 * One page of the tracker's issues, as `listUntilShort` asks for it.
 * @param given the listing to read
 * @param given.state the issue state to read
 * @param given.fields the fields of each issue
 * @param given.milestone when named, the rows of that milestone alone
 */
const issuePages = ({ state, fields, milestone }: { state: "open" | "closed" | "all"; fields: readonly ListedIssueField[]; milestone?: string; }) =>
  (limit: number, what: string) => hostRows().issueListingOf({ repo: trackerRepo(), state, limit, fields, what, ...(milestone === undefined ? {} : { milestone }), run: ghRun() });

/**
 * One page of the code repository's pull requests, as `listUntilShort` asks for it.
 * @param given the listing to read
 * @param given.state the pull request state to read
 * @param given.fields the fields of each pull request
 */
const pullPages = ({ state, fields }: { state: "open" | "closed"; fields: readonly ListedPullField[]; }) =>
  (limit: number, what: string) => hostRows().pullListingOf({ repo: codeRepo(), state, limit, fields, what, run: ghRun() });

type ClosingPrRef = { number: number, state: string, mergedAt: string | null };

type AlreadyMergedRow = { number: number, title: string, state: "ALREADY-MERGED", closedBy: number, mergedAt: string } | { number: number, title: string, state: "REOPENED-AFTER-MERGE", closedBy: number, mergedAt: string, reopenedAt: string };

/** Reports open rows that carry `ready` beside a label that means not pickable. */
function reportMutexViolations() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const violations = mutexViolations(issues);
  if (violations.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry `
      + `\`ready\` with a not-pickable label\n`);
    return 0;
  }
  for (const { number, title, conflicting } of violations) {
    process.stdout.write(`VIOLATION  ${rowName(number)} "${title}" -- ready + ${conflicting.join(", ")}\n`);
  }
  process.stderr.write(`\n${violations.length} row(s) carry \`ready\` alongside a label that already means `
    + `not pickable. Remove one or the other.\n`);
  return violations.length;
}

/**
 * Pure: which open issues carry `ready` together with a label that already means "not pickable"?
 * @param issues the open issues to check
 */
function mutexViolations(issues: LabelledIssue[]): Array<{ number: number; title: string; conflicting: string[]; }> {
  const violations = [];
  for (const { number, title, labels } of issues) {
    if (!labels.includes(READY_LABEL)) continue;
    const conflicting = MUTEX_LABELS.filter((label) => labels.includes(label));
    if (conflicting.length > 0) violations.push({ number, title, conflicting });
  }
  return violations;
}

/**
 * Reads the open issues and checks them against GitHub's own search index, refusing the whole read as partial when the two differ.
 * A query-based population must be checked against the search as well as its result, because an audit that counts only what its query could see reports a clean result regardless.
 * A mismatch is re-read once, since a live tracker moves between reads; the retry's result is named on stderr, and a second disagreement still refuses.
 */
export function fetchOpenIssuesChecked(): { issues: LabelledIssue[]; reportedCount: number; } {
  const issues = fetchOpenIssues();
  const reportedNumbers = fetchReportedOpenIssueNumbers();
  const first = openIssueSetSummary(issues.map((i) => i.number), reportedNumbers);
  if (first.agree) return { issues, reportedCount: reportedNumbers.length };

  const retryIssues = fetchOpenIssues();
  const retryReportedNumbers = fetchReportedOpenIssueNumbers();
  const second = openIssueSetSummary(retryIssues.map((i) => i.number), retryReportedNumbers);
  if (second.agree) {
    process.stderr.write(`ready-label-audit: the first read disagreed with GitHub's search index -- `
      + `examined-only: ${first.onlyExamined.join(", ") || "none"}; search-only: `
      + `${first.onlyReported.join(", ") || "none"}. A live tracker moving between two reads is the `
      + `ordinary state; the second read agrees, so this is named here rather than counted as partial.\n`);
    return { issues: retryIssues, reportedCount: retryReportedNumbers.length };
  }
  throw new Error(`ready-label-audit: examined open issues disagree with GitHub's search index on BOTH `
    + `reads -- refusing to audit a population that may have shrunk (or grown) for real, not merely `
    + `raced. Examined but not in search: ${second.onlyExamined.join(", ") || "none"}. In search but `
    + `not examined: ${second.onlyReported.join(", ") || "none"}.`);
}

/**
 * Reads every open issue's labels from the real board. Throws when `gh` fails or answers with an unknown shape, because a broken query must never read as an empty, clean sweep.
 */
function fetchOpenIssues(): LabelledIssue[] {
  return fetchIssues({ state: "open", limit: 200 });
}

/**
 * Reads issues from the real board, at the given state. Throws when `gh` fails, answers with an unknown shape, or returns exactly `limit` rows, since a full page is a bounded listing and not an answer.
 * A missing state reads as neither open nor closed, and `closedDebris` never reports such a row as closed.
 * @param given the read to make
 * @param given.state the issue state to read
 * @param given.limit how many issues the first ask requests
 */
function fetchIssues({ state, limit = FIRST_ASK }: { state: "open" | "all"; limit?: number; }): (LabelledIssue & { state?: "OPEN" | "CLOSED"; })[] {
  const listed = listUntilShort({ first: limit, what: `${state} issues`, list: issuePages({ state, fields: ["number", "title", "labels", "state"] }) });
  return listed.map((obj: ListedIssue, index: number) => {
    if (typeof obj.number !== "number" || typeof obj.title !== "string" || !Array.isArray(obj.labels)) {
      throw new Error(`ready-label-audit: entry ${index} is missing number/title/labels -- refusing to guess. `
        + `Got: ${JSON.stringify(obj).slice(0, 300)}`);
    }
    const state = obj.state === "OPEN" || obj.state === "CLOSED" ? obj.state : undefined;
    return state === undefined
      ? { number: obj.number, title: obj.title, labels: obj.labels }
      : { number: obj.number, title: obj.title, labels: obj.labels, state };
  });
}

/**
 * Asks for more until the answer is short, the one walk behind every list in this file, so a fix reaches every call site. A list that is not checked for truncation goes quiet once its population passes the cap, while a guarded cap fails closed.
 * @template Row
 * @param given the list to walk
 * @param given.list asks for one page of `limit` rows, and is told `what`
 * @param given.what names the list in a refusal
 * @param given.first the size of the first page asked for
 * @param given.repo the repository a refusal names, the tracker's by default
 */
function listUntilShort<Row>({ list, what, first = FIRST_ASK, repo = trackerRepo() }: {
        list: (limit: number, what: string) => { rows: Row[] } | { unreadable: string }; what: string;
        first?: number; repo?: string;
    }): Row[] {
  const maxAsks = asksToCeiling(first);
  for (let limit = first, asks = 1; ; limit = Math.min(limit * 2, MAX_ISSUE_FETCH), asks++) {
    if (asks > maxAsks) {
      throw new Error(`ready-label-audit: asked gh for ${what} ${asks - 1} times without `
        + `reaching either a short page or the ${MAX_ISSUE_FETCH} ceiling. That cannot happen `
        + `while the doubling and the ceiling check agree, so one of them has been changed -- `
        + `refusing to loop. A hang reports no count at all, which is worse than refusing.`);
    }
    const { rows: page } = readRefusing(() => list(limit, what), `could not list ${what} from ${repo} -- refusing to guess.`);
    if (page.length < limit) return page;
    if (limit >= MAX_ISSUE_FETCH) {
      throw new Error(`ready-label-audit: gh returned exactly ${limit} ${what}, the ceiling this walk `
        + `will ask for. That is indistinguishable from a truncated result and the count is a LOWER `
        + `BOUND, not a total -- refusing to report it as one.`);
    }
  }
}

/**
 * A read of the code host, refused in this file's words. A read that throws is reported as `refusal` followed by its message, and an answer of the `{ unreadable }` shape is reported in its own words; neither falls through to an empty answer.
 * @template Answer
 * @param read the read to make
 * @param refusal the sentence that opens the error when the read fails
 */
function readRefusing<Answer extends object>(read: () => Answer | { unreadable: string; }, refusal: string): Answer {
  let answer: Answer | { unreadable: string; };
  try {
    answer = read();
  } catch (cause) {
    throw new Error(`ready-label-audit: ${refusal} ${(cause as Error).message}`, { cause });
  }
  if ("unreadable" in answer) throw new Error(`ready-label-audit: ${answer.unreadable}`);
  return answer;
}

/**
 * How many asks it takes to double from `first` to the ceiling, inclusive.
 * The ask count bounds the walk on its own, so a comparison changed to the wrong operator refuses instead of asking forever: a hang reports no count at all, which is worse than a refusal.
 * @param first the size of the first ask
 */
function asksToCeiling(first: number): number {
  return Math.ceil(Math.log2(MAX_ISSUE_FETCH / Math.max(first, 1))) + 1;
}

/**
 * The open issue numbers GitHub's search index reports, asked the same question a second way so that it can be compared with `fetchIssues`.
 * It is not the repository's `open_issues_count`, which counts pull requests too and would never match the issue count.
 * It returns the numbers, not a count, so a disagreement can name the row. It throws on any failure: an empty list would read as no issues being open.
 */
export function fetchReportedOpenIssueNumbers(): number[] {
  return readRefusing(() => hostRows().reportedOpenIssueNumbersOf({ repo: trackerRepo(), run: ghRun() }),
    `could not read GitHub's reported open-issue numbers -- refusing to guess whether the examined population is complete.`).numbers;
}

/**
 * Pure: do two sets of open-issue numbers agree, and if not, which numbers are in one and not the other?
 * The sets are compared by number, because two counts of 66 and 65 cannot say which row differs.
 * @param examined the open issue numbers this file read
 * @param reported the open issue numbers GitHub's search index reports
 */
function openIssueSetSummary(examined: number[], reported: number[]): { agree: boolean; onlyExamined: number[]; onlyReported: number[]; } {
  const examinedSet = new Set(examined);
  const reportedSet = new Set(reported);
  const onlyExamined = examined.filter((n) => !reportedSet.has(n));
  const onlyReported = reported.filter((n) => !examinedSet.has(n));
  return { agree: onlyExamined.length === 0 && onlyReported.length === 0, onlyExamined, onlyReported };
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
function reportHandClaims() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const claims = handClaims(issues);
  if (claims.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry `
      + `ready + in-progress together -- the state a claim made outside row-claim.ts leaves\n`);
    return 0;
  }
  for (const claim of claims) process.stdout.write(handClaimFinding(claim));
  process.stderr.write(`\n${claims.length} row(s) carry \`ready\` beside \`in-progress\`. The remedy depends on `
    + `the cause -- see each line; \`row-claim.ts decline <n> --session=<holder>\` is the release in both.\n`);
  return claims.length;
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
    if (!labels.includes(READY_LABEL) || !labels.includes(CLAIM_LABEL)) continue;
    const sessions = labels.filter((label) => label.startsWith(SESSION_PREFIX));
    claims.push({ number, title, sessions });
  }
  return claims;
}

/**
 * Reports every open row that carries both board labels, naming the rows.
 * This is the opposite defect to `reportInvisibleRows`, and a promotion that writes its labels partially must be caught by a check as well as by the act.
 */
function reportBothBoardLabels() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = bothBoardLabels(issues);
  if (rows.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry both `
      + `\`${BACKLOG_LABEL}\` and \`${READY_LABEL}\`\n`);
    return 0;
  }
  for (const { number, title, labels } of rows) {
    process.stdout.write(`HALF-PROMOTED  ${rowName(number)} "${title}" -- [${labels.join(", ")}] -- carries BOTH `
      + `\`${BACKLOG_LABEL}\` and \`${READY_LABEL}\`. It is not hidden -- \`${BACKLOG_LABEL}\` is not in `
      + `work-gate's NOT_PICKABLE, so the row is still offered -- but \`readPromotableRows\` reads `
      + `\`--label ${BACKLOG_LABEL}\` server-side and excludes neither \`${READY_LABEL}\` nor anything `
      + `derived from it, so this row is counted as promotable stock WHILE ALSO BEING READY and the `
      + `backlog reads deeper than it is\n`);
  }
  process.stderr.write(`\n${rows.length} row(s) were promoted without the \`${BACKLOG_LABEL}\` label being `
    + `removed. Remove \`${BACKLOG_LABEL}\` -- never \`${READY_LABEL}\`: the promotion is the later, `
    + `deliberate act. Then promote through the one act that writes all three together, which cannot leave `
    + `this state: \`node packages/agent-org/src/row-file.ts --promote=<n> --session=<you>\`.\n`);
  return rows.length;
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
 * #2150: the three ways a row's board Status and its `ready` label can disagree, named so the report can
 * give each its own remedy. Two directions, and the first is split in two because its cause is known when
 * `backlog` is on the row and unknown when it is not.
 */
const STATUS_LABEL_KINDS = Object.freeze({
  /** Status `Ready`, labels say `backlog` and not `ready`: the promotion act stopped between its writes. */
  INTERRUPTED_PROMOTION: "interrupted-promotion",
  /** Status `Ready`, labels say neither `ready` nor `backlog`: somebody moved one field by hand. */
  STATUS_READY_LABEL_ABSENT: "status-ready-label-absent",
  /** `ready` on the labels, Status anything else: somebody moved one field by hand. */
  LABEL_READY_STATUS_ELSEWHERE: "label-ready-status-elsewhere",
});

/** Reports open rows whose board Status and `ready` label say different things. */
function reportStatusLabelDisagreements() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = statusLabelDisagreements(issues, fetchBoardItems());
  if (rows.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, every board Status `
      + `agrees with the \`${READY_LABEL}\` label\n`);
    return 0;
  }
  for (const { number, title, status, labels, kind } of rows) {
    process.stdout.write(`STATUS/LABEL DISAGREE  #${number} "${title}" -- Status \`${status}\`, labels `
      + `[${labels.join(", ")}] -- ${statusLabelRemedy(number, kind)}\n`);
  }
  process.stderr.write(`\n${rows.length} open row(s) have a board Status and a \`${READY_LABEL}\` label that `
    + `say different things, so one of the two is wrong. The remedy for each row is printed with it.\n`);
  return rows.length;
}

/**
 * What to do about each kind. An interrupted promotion has one right answer, to finish it; the two hand-moved kinds have two readings, and only whoever moved the field knows which is right, so both are printed.
 * `--promote` writes the Status and every label together and is idempotent, though it refuses a claimed row.
 * @param number the row's issue number
 * @param kind one of `STATUS_LABEL_KINDS`
 */
function statusLabelRemedy(number: number, kind: string) {
  const promote = `\`pnpm run row-file --promote=${number} --session=<you>\``;
  if (kind === STATUS_LABEL_KINDS.INTERRUPTED_PROMOTION) {
    return `an INTERRUPTED PROMOTION -- the act moves the Status first and writes the labels second, and the `
      + `label write did not land. Finish it: ${promote} (idempotent)`;
  }
  if (kind === STATUS_LABEL_KINDS.STATUS_READY_LABEL_ABSENT) {
    return `a field moved by hand, and TWO READINGS: if the row IS ready, ${promote}; if it is NOT, move the `
      + `Status back to the column its labels describe`;
  }
  return `a field moved by hand, and TWO READINGS: if the row IS ready, ${promote}; if it is NOT, remove `
    + `\`${READY_LABEL}\` and put the labels back to what the Status says`;
}

/**
 * Open rows whose board Status and `ready` label disagree, in both directions.
 * Every other check here reads labels, so this is the one that compares a label with the board. It owns the row where both fields exist and contradict each other; a null Status and an unboarded row are skipped, since other checks report them.
 * A failed label write after `row-file --promote` leaves `Ready` beside `backlog`, and this check reports that to everyone, not only to whoever ran the act.
 * Only `ready` is compared: the claim lifecycle moves the other label and Status pairs through `row-claim`, so they are not this row's population.
 * The labels and the board are read separately, so a promotion landing between the reads can be reported once and clear on the next run.
 * @param issues the open issues, as `fetchOpenIssuesChecked` returns them
 * @param boardItems the Project board's items, each with its issue number and Status
 */
function statusLabelDisagreements(issues: LabelledIssue[], boardItems: Array<{ number: number | null; status: string | null; }>): Array<{ number: number; title: string; status: string; labels: string[]; kind: string; }> {
  const openByNumber = new Map((issues ?? []).map((i) => [Number(i.number), i]));
  const found: ReturnType<typeof statusLabelDisagreements> = [];
  for (const { number, status } of boardItems ?? []) {
    const issue = number === null ? undefined : openByNumber.get(number);
    if (issue === undefined || status === null) continue;
    const labels = (issue.labels ?? []).map((label) => String(label));
    const kind = statusLabelKind(status, labels);
    if (kind === null) continue;
    found.push({ number: Number(issue.number), title: String(issue.title ?? ""), status, labels, kind });
  }
  return found.sort((a, b) => a.number - b.number);
}

/**
 * @param status the board Status, not null
 * @param labels the row's label names
 * @returns one of `STATUS_LABEL_KINDS`, or `null` when the two agree
 */
function statusLabelKind(status: string, labels: string[]): string | null {
  const labelSaysReady = labels.includes(READY_LABEL);
  const statusSaysReady = status === READY_STATUS;
  if (statusSaysReady && !labelSaysReady) {
    return labels.includes(BACKLOG_LABEL)
      ? STATUS_LABEL_KINDS.INTERRUPTED_PROMOTION : STATUS_LABEL_KINDS.STATUS_READY_LABEL_ABSENT;
  }
  if (labelSaysReady && !statusSaysReady) return STATUS_LABEL_KINDS.LABEL_READY_STATUS_ELSEWHERE;
  return null;
}

type ReadyRowWithBody = { number: number, title: string, labels: string[], body: string };

/** Reports every open `ready` row that `row-claim` would refuse for a missing template section. */
function reportUnclaimableReadyRows() {
  const rows = fetchReadyRowsWithBodies();
  const found = unclaimableReadyRows(rows);
  if (found.length === 0) {
    process.stdout.write(`OK  ${rows.length} open \`${READY_LABEL}\` row(s) checked, every one states `
      + `${REQUIRED_FIELDS.join(", ")} -- none would be refused at claim\n`);
    return 0;
  }
  for (const { number, title, missing, reason } of found) {
    process.stdout.write(`UNCLAIMABLE  ${rowName(number)} "${title}" -- carries \`${READY_LABEL}\` and is missing `
      + `${missing.length > 0 ? missing.join(", ") : `a section the rule refused for (${reason})`}, so the gate `
      + `offers it and \`row-claim\` refuses it: the claimant pays a turn for a defect in somebody else's `
      + `filing\n`);
  }
  process.stdout.write(`unclaimable ready rows: ${found.length} of ${rows.length} open \`${READY_LABEL}\` `
    + `row(s)\n`);
  process.stderr.write(`\n${found.length} \`${READY_LABEL}\` row(s) would be refused at claim. Add each `
    + `missing \`## <Field>\` section with real content -- the row is not wrong to be Ready once it says what a `
    + `worker would run, and removing \`${READY_LABEL}\` instead hides the defect rather than fixing it.\n`);
  return found.length;
}

/**
 * Every open row carrying `ready`, with its body, which `fetchIssues` does not carry.
 * The read is a connection, so GitHub filters by label server-side, and `readRowsByLabel` refuses a population it cannot hold whole.
 * An entry with no `body` string throws: an empty body is a real fact (every section missing), while an absent key means the question was asked wrong, and reading it as empty would report a row unclaimable on a field nobody read.
 */
export function fetchReadyRowsWithBodies(): ReadyRowWithBody[] {
  const parsed = readLabelledRows({ what: "open ready rows with bodies", label: READY_LABEL, select: "number title body labels(first:50){nodes{name}}" })
    .map(asListJson);
  return parsed.map((entry: unknown, index: number) => {
    const obj = (entry as { number?: unknown, title?: unknown, labels?: unknown, body?: unknown });
    const isReadyRow = (candidate: typeof obj): candidate is { number: number; title: string; labels: unknown[]; body: string } => typeof candidate.number === "number"
      && typeof candidate.title === "string" && Array.isArray(candidate.labels) && typeof candidate.body === "string";
    if (!isReadyRow(obj)) {
      throw new Error(`ready-label-audit: ready row entry ${index} is missing number/title/labels/body -- `
        + `refusing to guess. Got: ${JSON.stringify(entry).slice(0, 300)}`);
    }
    const labels = obj.labels.map((label: unknown) => {
      const name = (label as { name?: unknown })?.name;
      if (typeof name !== "string") {
        throw new Error(`ready-label-audit: issue #${obj.number} has a label with no name -- refusing to `
          + `guess. Got: ${JSON.stringify(label)}`);
      }
      return name;
    });
    return { number: obj.number, title: obj.title, labels, body: obj.body };
  });
}

/**
 * The open rows of the tracker carrying `label`, thrown as this file's refusal when they cannot be read.
 * @param given the label to read and the field selection
 * @param given.what names the read in a refusal
 * @param given.label the label the rows carry
 * @param given.select the GraphQL selection of each row
 */
function readLabelledRows({ what, label, select }: { what: string; label: string; select: string; }): any[] {
  try {
    return readRowsByLabel({ label, state: "OPEN", select, repo: trackerRepo(), run: ghRun() });
  } catch (cause) {
    throw new Error(`ready-label-audit: could not list ${what} from ${trackerRepo()} -- refusing to guess. ${(cause as Error).message}`, { cause });
  }
}

/**
 * Open `ready` rows that `row-claim` would refuse for a missing template section.
 * Which sections are required is not restated here: the verdict and the names both come from the rule module, and a second copy would drift. If the two ever disagree, the row is still reported, with the rule's own sentence.
 * A hand promotion is three label writes that no act mediates, so nothing else checks the template for it.
 * It is its own population, not folded into the mutex or debris checks, because its remedy is adding a section, not removing a label.
 * @param rows the open `ready` rows, with their bodies
 */
function unclaimableReadyRows(rows: ReadyRowWithBody[]): Array<{ number: number; title: string; missing: string[]; reason: string; }> {
  return (rows ?? [])
    .filter((row) => (row.labels ?? []).includes(READY_LABEL))
    .flatMap((row) => {
      const number = Number(row.number);
      const reason = templateFieldsReason(row.body ?? "", number);
      if (reason === null) return [];
      return [{ number, title: String(row.title ?? ""), missing: missingTemplateFields(row.body ?? ""), reason }];
    });
}

/**
 * Reports open rows that carry neither `backlog` nor `ready`, which the gate cannot reach at all.
 * `reportLabelless` catches rows with no labels; this catches a carefully labelled row that no cause reads, so no session is ever ordered to touch it.
 * An `epic` is read on its own label, and a `meta` row is a process thread, so neither is a finding; a claimed row is reached by its owner, see `invisibleRows`.
 */
function reportInvisibleRows() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = invisibleRows(issues);
  if (rows.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, every one is `
      + `reachable: it carries \`${BACKLOG_LABEL}\`, \`${READY_LABEL}\`, \`epic\`, \`parked\` or \`meta\`, or it is claimed `
      + `(\`${CLAIM_LABEL}\`) and its owner is working it\n`);
    return 0;
  }
  for (const { number, title, labels } of rows) {
    process.stdout.write(`UNREACHABLE  ${rowName(number)} "${title}" -- [${labels.join(", ")}] -- UNCLAIMED, and `
      + `carries neither \`${BACKLOG_LABEL}\` nor \`${READY_LABEL}\`, and \`work-gate\` reads both SERVER-SIDE by label, so no `
      + `cause can see this row and no session will ever be ordered to touch it. Add \`${BACKLOG_LABEL}\` (or `
      + `\`${READY_LABEL}\` if it is genuinely startable), or close it -- on an unclaimed row that label is what `
      + "makes a cause read it, so following this changes the row's reachability rather than only this "
      + "line\n");
  }
  process.stdout.write(`invisible rows: ${rows.length} of ${issues.length} open issue(s)\n`);
  return rows.length;
}

/**
 * The labels that make an unclaimed row visible to a gate cause: `backlog` and `ready` are read by the work gate, `epic` by `readEpics`, and a `meta` row is a process thread nobody is meant to promote.
 * `parked` is listed because `ceo` schedules a row parked on purpose, so it is not forgotten. `blocked` is not listed, because whether a blocked-only row is reached is a ruling this list does not make.
 */
const REACHED_BY_A_CAUSE = [BACKLOG_LABEL, READY_LABEL, "epic", "meta", "parked"];

/**
 * Pure: the open rows no cause can reach.
 * A claimed row is reached by its owner, not by a cause: the work gate's `NOT_STARTABLE` filters a claimed row out even when it carries `backlog`, so adding `backlog` to one could never make it reachable.
 * A claim whose holder has gone is handed to `reportDeadClaims`, which owns stale claims, since a label cannot say whether the session behind it is alive.
 * A row with no labels at all is `reportLabelless`'s finding and is left out here.
 * @param issues the open issues, with labels already normalised to strings
 */
export function invisibleRows(issues: LabelledIssue[]) {
  return (issues ?? [])
    .map((i) => ({ number: Number(i.number), title: String(i.title ?? ""),
      labels: (i.labels ?? []).map((label) => String(label)) }))
    .filter((r) => r.labels.length > 0)
    .filter((r) => !r.labels.includes(CLAIM_LABEL))
    .filter((r) => !r.labels.some((n) => REACHED_BY_A_CAUSE.includes(n)));
}

/**
 * Reports open rows carrying no labels at all. Every other check here enumerates by label, so a labelless row is invisible to all of them at once, and the wording says so rather than calling it merely unlabelled.
 */
function reportLabelless() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = labellessRows(issues);
  if (rows.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none carry `
      + `zero labels\n`);
    return 0;
  }
  for (const { number, title } of rows) {
    process.stdout.write(`NO LABELS  ${rowName(number)} "${title}" -- carries no label at all, so it is absent `
      + `from every other check in this audit, and from the Ready lane, the backlog view, the WIP count, `
      + `the dead-claim check, the hourly table and the section-backfill sweep, all of which enumerate by `
      + `label\n`);
  }
  process.stderr.write(`\n${rows.length} row(s) carry no label at all. Add at least one -- \`backlog\` is `
    + `the safe default, and which is right is a human judgement -- so they become visible to every `
    + `check that reads this tracker.\n`);
  return rows.length;
}

/**
 * Pure: which open issues carry no labels at all? Absent, not merely unclaimed or blocked: every check here reads by label, so a labelless row is invisible to all of them at once. Filing requires no label, so nothing else stops one.
 * @param openIssues the open issues to check
 */
export function labellessRows(openIssues: LabelledIssue[]): LabelledIssue[] {
  return openIssues.filter((i) => i.labels.length === 0);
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
  const titles = new Map(issues.map((i) => [i.number, i.title]));
  for (const { number, labels, kind } of findings) {
    const head = kind === "NONE" ? `NO STATE LABEL  ${rowName(number)}` : `TWO STATE LABELS  ${rowName(number)}  ${labels.join(", ")}`;
    process.stdout.write(`${head} "${titles.get(number) ?? ""}" -- ${kind === "NONE"
      ? "it is absent from the Ready lane, the claim pool and every label-keyed count"
      : `each reader resolves two states its own way, and \`parked\` and \`epic\` REPLACE \`${BACKLOG_LABEL}\` rather than sit beside it`}\n`);
  }
  process.stderr.write(`\n${findings.length} of ${issues.length} open row(s) (GitHub reports ${reportedCount}) are not in exactly one of `
    + `${STATE_LABELS.join(", ")}. Promoting or migrating them is \`product-manager\`'s, by hand with the reason recorded -- never this tool's.\n`);
  return findings.length;
}

/**
 * Reports closed rows that still carry a pickable or claimed label. It is a separate listing with its own wording, so debris is never read as a contradiction.
 * It reports only: stripping labels is `product-manager`'s act.
 * A closed row is never returned to `ready` by `decline`, which is why the claimed rows can be cleared with it; a row holding only `ready` has no claim for it to release.
 */
function reportClosedDebris() {
  const issues = fetchAllIssues();
  const debris = closedDebris(issues);
  if (debris.length === 0) {
    process.stdout.write(`OK  no closed issue carries \`${READY_LABEL}\`, \`${CLAIM_LABEL}\` or a \`${SESSION_PREFIX}*\` label\n`);
    return 0;
  }
  for (const { number, title, debris: labels } of debris) {
    process.stdout.write(`DEBRIS  ${rowName(number)} "${title}" -- closed, still carries ${labels.join(", ")}\n`);
  }
  const readyOnClosed = debris.filter((d) => d.debris.includes(READY_LABEL)).length;
  const claimedDebris = debris.filter((d) => d.debris.includes(CLAIM_LABEL));
  process.stderr.write(`\n${debris.length} closed row(s) still carry a pickable/claimed label -- nobody `
    + `will act on these, but a Ready count taken by label rather than by state is wrong by `
    + `${readyOnClosed} because of them. Stale bookkeeping, not a contradiction: ${claimedDebris.length} `
    + `still carry \`${CLAIM_LABEL}\` and can be cleared with \`node packages/agent-org/src/row-claim.ts decline <n> `
    + `--session=<whoever holds it>\` (safe here -- a closed row is never returned to \`${READY_LABEL}\`); the `
    + `rest carry only \`${READY_LABEL}\` or a stray \`${SESSION_PREFIX}\`/\`runner:\` label, which decline has no claim to `
    + `release and the tracker owner clears by hand.\n`);
  return debris.length;
}

/**
 * Pure: which closed issues still carry a label that means pickable or claimed?
 * This is a separate population from `mutexViolations`, because collapsing the two would bury the real open-row contradictions under stale bookkeeping on closed rows.
 * @param issues the open and closed issues, with their states
 */
function closedDebris(issues: (LabelledIssue & { state?: "OPEN" | "CLOSED"; })[]): Array<{ number: number; title: string; debris: string[]; }> {
  const found = [];
  for (const { number, title, labels, state } of issues) {
    if (state !== "CLOSED") continue;
    const debris = labels.filter(isClosedDebrisLabel);
    if (debris.length > 0) found.push({ number, title, debris });
  }
  return found;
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

/** Every issue, open and closed, in one call. `mutexViolations` keeps reading only the open ones. */
function fetchAllIssues(): (LabelledIssue & { state?: "OPEN" | "CLOSED"; })[] {
  return fetchIssues({ state: "all" });
}

/** Reports open rows that a decline should have restored to `ready`, and did not. */
function reportStrandedByIncompleteDecline() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const stranded = strandedByIncompleteDecline(issues);
  if (stranded.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, none are `
      + "stranded by an incomplete decline\n");
    return 0;
  }
  for (const { number, title } of stranded) {
    process.stdout.write(`STRANDED  ${rowName(number)} "${title}" -- was ready before a claim, declined, `
      + `never restored to \`ready\`\n`);
  }
  process.stderr.write(`\n${stranded.length} row(s) were ready, got claimed and correctly declined, and `
    + "the restore did not happen -- invisible to the Ready queue. See #449.\n");
  return stranded.length;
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

/**
 * Reports open rows with no item on the Project board. Neither a label check nor a Status check can see such a row, since there is no item to read a Status from.
 * It covers every open row, not only `ready` ones.
 */
function reportAbsentFromBoard() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const items = fetchBoardItems();
  const boardNumbers = new Set(
    (items.map((i) => i.number).filter((n) => n !== null) as number[]),
  );
  const missing = openRowsAbsentFromBoard(issues, boardNumbers);
  if (missing.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, every one has `
      + `an item on Project ${PROJECT_NUMBER}\n`);
    return 0;
  }
  for (const { number, title } of missing) {
    process.stdout.write(`ABSENT  #${number} "${title}" -- open, and not on the board at all\n`);
  }
  process.stderr.write(`\n${missing.length} open row(s) have no Project item -- Project ${PROJECT_NUMBER} `
    + `is the view the chairman reads, and a row off it is invisible there.\n`);
  return missing.length;
}

/**
 * Pure: which open issues have no item on the Project board at all?
 * The Project is the view the chairman reads, so a row missing from it is invisible there.
 * @param openIssues the list of LabelledIssue
 * @param boardNumbers issue numbers that have an item on the Project
 */
export function openRowsAbsentFromBoard(openIssues: LabelledIssue[], boardNumbers: Set<number>): LabelledIssue[] {
  return openIssues.filter((i) => !boardNumbers.has(i.number));
}

/** Reports the claims nobody is working. Returns the count, so the caller decides severity. */
function reportDeadClaims() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const claimed = issues.filter((i) => i.labels.includes(CLAIM_LABEL));
  const stale = claimsNobodyIsWorking(claimed, fetchClaimActivity(claimed.map((i) => i.number)));
  if (stale.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked; every `
      + `\`${CLAIM_LABEL}\` row has an open PR, a push, or a comment in the last four hours -- the same `
      + "three legs as `ceo`'s release rule (#723)\n");
    return 0;
  }
  for (const claim of stale) {
    process.stdout.write(formatDeadClaimLine(claim));
  }
  process.stderr.write(`\n${stale.length} \`in-progress\` row(s) nobody is working. A claim with no `
    + "holder is invisible to everyone reading the board.\n");
  return stale.length;
}

/**
 * The line names the criterion it applied, so a reader can tell a changed rule from a changed row. It is pure, so the string can be tested without spawning `gh`.
 * @param given the stale claim
 * @param given.number the row's issue number
 * @param given.title the row's title
 * @param given.sessions the `session:` labels that hold the row
 * @param given.minutes minutes since the newest push to the row's branch, or null when there is no branch
 */
function formatDeadClaimLine({ number, title, sessions, minutes }: { number: number; title: string; sessions: string[]; minutes: number | null; }) {
  const held = sessions.length > 0 ? sessions.join(", ") : "nobody (no session label)";
  const age = minutes === null ? "no branch at all" : `last push ${minutes} min ago`;
  return `DEAD-CLAIM  ${rowName(number)} "${title}" -- held by ${held}, no open PR, ${age}, `
    + "no comment in the window -- none of `ceo`'s three legs (#723)\n";
}

/**
 * The facts `claimsNobodyIsWorking` needs, read from the real repository.
 * They are separated from the decision so the decision can be driven by fixtures: the live tracker is clean most of the time, so a check exercised only against it is one that has never been seen to fire.
 * The open pull requests are read through the checked walk, because an under-read here would release a claim that somebody is working.
 * Only a closing keyword counts as work in flight, not a passing mention of the row.
 * The claim's age comes from its label event, the only clock that separates not started from never started.
 * The newest comment's age counts, since comments come back oldest-first; the first comment would make every long-lived row read as dead.
 * @param numbers the row numbers to read
 * @param deps the reads' seams, injected by a test
 * @param deps.run runs `git` for the branches' ages, and nothing else
 */
function fetchClaimActivity(numbers: number[], { run = defaultRun }: { run?: typeof defaultRun; } = {}) {
  const hasOpenPr: Map<number, boolean> = new Map();
  const lastPushMinutes: Map<number, number> = new Map();
  const claimedMinutes: Map<number, number> = new Map();
  const lastCommentMinutes: Map<number, number> = new Map();
  if (numbers.length === 0) return { hasOpenPr, lastPushMinutes, claimedMinutes, lastCommentMinutes };

  const prs = listUntilShort({ what: "open PRs", repo: codeRepo(), list: pullPages({ state: "open", fields: ["number", "body", "headRefName"] }) });
  for (const rowNumber of numbers) {
    if (prs.some((pr) => new RegExp(`[Cc]loses:?\\s+#${rowNumber}(?![0-9])`).test(pr.body ?? ""))) {
      hasOpenPr.set(rowNumber, true);
    }
  }

  for (const [n, minutes] of branchAges(numbers, run)) lastPushMinutes.set(n, minutes);
  for (const rowNumber of numbers) {
    const minutes = claimMinuteOf(rowNumber);
    if (minutes !== null) claimedMinutes.set(rowNumber, minutes);
  }
  for (const rowNumber of numbers) {
    const minutes = commentMinuteOf(rowNumber);
    if (minutes !== null) lastCommentMinutes.set(rowNumber, minutes);
  }
  return { hasOpenPr, lastPushMinutes, claimedMinutes, lastCommentMinutes };
}

/**
 * Minutes since the row was claimed, or null when its timeline cannot be read: such a row is left absent, never assumed fresh.
 * @param number the row's issue number
 */
function claimMinuteOf(number: number): number | null {
  try {
    const at = hostRows().newestLabeledAtOf({ repo: trackerRepo(), number, label: CLAIM_LABEL, run: ghRun() });
    return at ? Math.floor((Date.now() - Date.parse(at)) / 60000) : null;
  } catch {
    return null;
  }
}

/**
 * Minutes since the row's newest comment, or null when its comments cannot be read: such a row is left absent, never assumed fresh.
 * @param number the row's issue number
 */
function commentMinuteOf(number: number): number | null {
  try {
    const at = hostRows().newestCommentAtOf({ repo: trackerRepo(), number, run: ghRun() });
    return at ? Math.floor((Date.now() - Date.parse(at)) / 60000) : null;
  } catch {
    return null;
  }
}

/**
 * The age of the newest branch whose name ends in each row number. A row with no branch stays absent rather than becoming a large age, since the caller must tell "not pushed yet" from "never existed".
 * @param numbers the row numbers to look for
 * @param run runs `git`
 */
function branchAges(numbers: number[], run: typeof defaultRun): Map<number, number> {
  const ages: Map<number, number> = new Map();
  const refs = run("git", ["for-each-ref", "--format=%(refname:short) %(committerdate:unix)",
    "refs/remotes/origin"]);
  const now = Math.floor(Date.now() / 1000);
  for (const line of refs.split("\n")) {
    const [name, when] = line.trim().split(/\s+/);
    if (!name || !when) continue;
    const match = /-(\d+)$/.exec(name);
    if (!match || !numbers.includes(Number(match[1]))) continue;
    const rowNumber = Number(match[1]);
    const minutes = Math.floor((now - Number(when)) / 60);
    const prev = ages.get(rowNumber);
    if (prev === undefined || minutes < prev) ages.set(rowNumber, minutes);
  }
  return ages;
}

/**
 * Pure: which `in-progress` rows have no open pull request and no push behind them?
 * A claim says a session is working the row now, so it is checked: a claim nobody can falsify is only a decoration.
 * An open pull request is proof of work in flight, a recent push is work not yet in a pull request, and a recent comment is work that has produced no commit. A row is stale only when none of the three holds.
 * The claim's own age is the clock: a row claimed minutes ago has no branch because nobody has pushed yet, and a row claimed long ago has none because nobody started, so only the claim time tells them apart.
 * A comment counts as `ceo`'s release rule counts it, since a guard that disagrees with the rule trains its reader to overrule it. Every session posts as the same GitHub user, so any comment counts, not only the claimant's; the error is toward not releasing a claim, the safe direction for a release authority.
 * `behind` is not a signal: during a drain every merge puts every branch behind.
 * A comment is read after the push, so the reported minutes still describe the branch.
 * @param issues the rows to check, each with `number`, `title` and `labels`
 * @param activity the facts about each row, which travel together
 * @param activity.hasOpenPr whether each row has an open pull request
 * @param activity.lastPushMinutes minutes since each row's newest branch push
 * @param activity.claimedMinutes minutes since each row was claimed
 * @param activity.lastCommentMinutes minutes since each row's newest comment; optional, and absent reads as no comment seen, never as fresh
 * @param staleAfterMinutes how old a signal must be before it stops counting as live
 */
function claimsNobodyIsWorking(issues: { number: number; title: string; labels: string[]; }[], activity: {
        hasOpenPr: Map<number, boolean>; lastPushMinutes: Map<number, number>;
        claimedMinutes: Map<number, number>; lastCommentMinutes?: Map<number, number>;
    }, staleAfterMinutes: number = 240) {
  const { hasOpenPr, lastPushMinutes, claimedMinutes, lastCommentMinutes } = activity;
  const stale = [];
  for (const issue of issues) {
    if (!issue.labels.includes(CLAIM_LABEL)) continue;
    if (hasOpenPr.get(issue.number)) continue;

    const claimAge = claimedMinutes.get(issue.number);
    if (claimAge !== undefined && claimAge < staleAfterMinutes) continue;

    const age = lastPushMinutes.get(issue.number);
    if (age !== undefined && age < staleAfterMinutes) continue;

    const commentAge = lastCommentMinutes?.get(issue.number);
    if (commentAge !== undefined && commentAge < staleAfterMinutes) continue;

    stale.push({ number: issue.number, title: issue.title,
      sessions: issue.labels.filter((label) => label.startsWith(SESSION_PREFIX)),
      minutes: age ?? null, claimedMinutesAgo: claimAge ?? null });
  }
  return stale;
}

/**
 * Reports open rows that a merged pull request already declares closed. Every row advertising a live state is checked, ready or claimed, since a check filtered to one label would miss the other.
 * A reopened row is printed on every run but not counted: it is a fix someone put back on purpose, not debris to close.
 */
function reportAlreadyMerged() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const liveRows = issues.filter((i) => livesStateLabels(i.labels));
  const numbers = liveRows.map((i) => i.number);
  const refsByIssue = fetchClosingPrRefs(numbers);
  const reopenByIssue = fetchLatestReopenedAt(numbers);
  const flagged = readyRowsAlreadyMerged(liveRows, refsByIssue, reopenByIssue);
  const alreadyMerged = flagged.filter((row) => row.state === "ALREADY-MERGED");
  const reopenedAfterMerge = flagged.filter((row) => row.state === "REOPENED-AFTER-MERGE");
  if (flagged.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, no \`ready\` `
      + `or \`in-progress\` issue is already closed by a merged PR\n`);
    return 0;
  }
  for (const row of alreadyMerged) {
    process.stdout.write(`ALREADY-MERGED  ${rowName(row.number)} "${row.title}" -- PR #${row.closedBy} merged and `
      + `declares \`Closes #${row.number}\`, but the row is still open and claims a live state\n`);
  }
  for (const row of reopenedAfterMerge) {
    process.stdout.write(`REOPENED-AFTER-MERGE  ${rowName(row.number)} "${row.title}" -- PR #${row.closedBy} `
      + `merged ${row.mergedAt} and declared \`Closes #${row.number}\`, but the row was reopened `
      + `${row.reopenedAt}, AFTER that merge -- a refuted fix, not debris\n`);
  }
  if (alreadyMerged.length > 0) {
    process.stderr.write(`\n${alreadyMerged.length} open row(s) already shipped on main via a merged PR -- `
      + `picking one would mean discovering the fix already exists, and a claimed one is a session `
      + `credited with work that is done.\n`);
  }
  return alreadyMerged.length;
}

/**
 * The latest reopen of each issue, read from its own timeline, since a label records what somebody set and not when the row came back.
 * It asks for the newest event, because timeline items come back oldest first. It throws on any failure, since an empty map would read every issue as never reopened.
 * @param issueNumbers the issues to ask about
 * @returns issue number -> its latest reopen's ISO timestamp, or null if
 *   the issue has never been reopened
 */
function fetchLatestReopenedAt(issueNumbers: number[]): Map<number, string | null> {
  return readRefusing(() => hostRows().latestReopenedAtOf({ repo: trackerRepo(), numbers: issueNumbers, run: ghRun() }),
    "could not resolve reopen history -- refusing to guess.").reopenedAt;
}

/**
 * The pull requests that would close each issue, read in one request. An empty list makes no call, since an empty alias list is not valid GraphQL.
 * It throws on any failure, since an empty map would read as no row being already merged.
 * @param issueNumbers the issues to ask about
 */
function fetchClosingPrRefs(issueNumbers: number[]): Map<number, ClosingPrRef[]> {
  return readRefusing(() => hostRows().closingReferencesOf({ repo: trackerRepo(), numbers: issueNumbers, run: ghRun() }),
    "could not resolve closing PR references -- refusing to guess.").references;
}

/**
 * A row that advertises a live state, pickable or claimed. Both are claims about the present, and both are falsified the same way: by the work already being on main.
 * @param labels the row's label names
 */
function livesStateLabels(labels: string[]) {
  return labels.includes(READY_LABEL) || labels.includes(CLAIM_LABEL);
}

/**
 * Pure: which open `ready` or claimed issues does a merged pull request already claim to close?
 * It is keyed on a closing reference, never a bare mention, and only a merged pull request counts: an open pull request that declares a close is something a worker would want to know, not a reason to hide the row.
 * The latest reopen is compared with the most recent merge, because a row can cycle through more than once, and only the latest event on each side is in a race. A row reopened after the merge that referenced it is a refuted fix, not a forgotten one.
 * @param readyIssues open issues already filtered to a live-state label
 * @param closingRefsByIssue issue number -> the PRs that would close it
 * @param latestReopenByIssue issue number -> its latest `reopened` timestamp, read from the issue's own timeline, never from a label; absent or null means never reopened
 */
function readyRowsAlreadyMerged(readyIssues: LabelledIssue[], closingRefsByIssue: Map<number, ClosingPrRef[]>, latestReopenByIssue: Map<number, string | null> = new Map()): AlreadyMergedRow[] {
  const flagged: AlreadyMergedRow[] = [];
  for (const issue of readyIssues) {
    const refs = closingRefsByIssue.get(issue.number) ?? [];
    const merged = refs.filter((ref) => ref.state === "MERGED" && ref.mergedAt);
    if (merged.length === 0) continue;
    const mostRecentMerge = merged.reduce(
      (a, b) => ((a.mergedAt as string) > (b.mergedAt as string) ? a : b),
    );
    const mergedAt = (mostRecentMerge.mergedAt as string);
    const reopenedAt = latestReopenByIssue.get(issue.number);
    if (reopenedAt && reopenedAt > mergedAt) {
      flagged.push({ number: issue.number, title: issue.title, state: "REOPENED-AFTER-MERGE",
        closedBy: mostRecentMerge.number, mergedAt, reopenedAt });
    } else {
      flagged.push({ number: issue.number, title: issue.title, state: "ALREADY-MERGED",
        closedBy: mostRecentMerge.number, mergedAt });
    }
  }
  return flagged;
}

/**
 * Reports closed rows whose claimant cannot be recovered. The label is removed when a row closes, but the event that applied it stays on the timeline, so a closed row can still name its claimant.
 * Only the gap is reported, not the recovered rows, which would bury it; the count of recovered rows is stated so an empty list is not mistaken for an empty population.
 * A row is unattributable only because the timeline was asked: it is a hand claim, whose label write left no event.
 */
function reportUnattributableClosedRows() {
  const rows = fetchClosedRowEvents({ openIssues: fetchOpenIssues() });
  const historical = unattributableClosedRows(rows);
  const gated = reportableUnattributable(rows, { since: PROVENANCE_REQUIRED_FROM });
  const notPlanned = unattributableClosedRows(rows, { since: PROVENANCE_REQUIRED_FROM }).length
    - gated.length;
  const recovered = rows.length - historical.length;
  process.stdout.write(`${rows.length} closed row(s) read; ${recovered} name their claimant and the `
    + `window from the timeline, label or no label. ${historical.length} carry no claim event at all -- `
    + `rows claimed by hand before #673 closed that route, where no record was ever written and none can `
    + `be recovered. ${notPlanned} row(s) closed NOT_PLANNED are not counted: they were never worked, so `
    + `"who worked this" has no answer and its absence is not a defect.\n`);
  return reportProvenanceOf(gated);
}

/** What each verdict prints as. Only `undeclared` is a finding. */
const PROVENANCE_MARK = { worker: "ATTRIBUTED", work: "WORK, NOT WORKER", undeclared: "NEEDS A PERSON" };

/**
 * The three verdicts are printed apart, because collapsing them would put work that shipped correctly beside a row whose history cannot be reconstructed. Only `undeclared` is a finding.
 * Its writers are injected so a test can prove this function emits the right sentence, not only that a helper returns it.
 * @param gated the rows that need a verdict
 * @param deps the writers and the closing-pull-request reader, injected by a test
 * @param deps.closingPrFor reads a row's closing pull request, from the network by default
 * @param deps.out writes the per-row lines
 * @param deps.err writes the remedy summary
 */
function reportProvenanceOf(gated: ReturnType<typeof reportableUnattributable>, { closingPrFor = fetchClosingPullRequest,
  out = (text) => process.stdout.write(text), err = (text) => process.stderr.write(text) }: {
        closingPrFor?: (number: number) => ReturnType<typeof fetchClosingPullRequest>;
        out?: (text: string) => void; err?: (text: string) => void;
    } = {}): number {
  const verdicts = provenanceVerdicts(gated, closingPrFor);
  for (const { number, title, closedAt, verdict, line } of verdicts) {
    out(`${PROVENANCE_MARK[verdict]}  #${number} "${title}" -- closed ${closedAt}, ${line}\n`);
  }
  const undeclared = provenanceFindings(verdicts);
  if (undeclared.length === 0) {
    out(`OK  every row closed since ${PROVENANCE_REQUIRED_FROM} that was actually `
      + `worked names its claimant or the pull request that declared it\n`);
    return 0;
  }
  err(provenanceRemedySummary(verdicts));
  return undeclared.length;
}

/**
 * Every reportable row with its verdict. It is pure given `closingPrFor`, so the finding count can be tested without the network.
 * The closing pull request is kept, not only the verdict read off it, because the two `undeclared` sub-cases need different remedies.
 * @param gated the rows that need a verdict
 * @param closingPrFor reads a row's closing pull request
 */
function provenanceVerdicts(gated: ReturnType<typeof reportableUnattributable>, closingPrFor: (number: number) => ReturnType<typeof fetchClosingPullRequest>) {
  return gated.map(({ number, title, closedAt }) => {
    const closingPr = closingPrFor(number);
    return { number, title, closedAt, closingPr, ...attributionFor(closingPr) };
  });
}

/**
 * The paragraph the provenance check exits with, giving one followable command per `undeclared` sub-case.
 * The verdict is read from the pull request's labels, which only the pull request's own label write changes, so the remedy labels the pull request and not the row.
 * A guard message must be followable: following the refusal has to fix what it refused.
 * @param verdicts the rows with their verdicts
 * @returns the paragraph to print
 */
function provenanceRemedySummary(verdicts: ReturnType<typeof provenanceVerdicts>): string {
  const undeclared = verdicts.filter((v) => v.verdict === "undeclared");
  const remedies = undeclared.flatMap((verdict) => {
    const pr = labellablePr(verdict.closingPr);
    return pr === null ? [] : [`    #${verdict.number}:  gh pr edit ${pr.number} --add-label session:<who ran it>\n`];
  });
  const unrecoverable = undeclared.filter((v) => labellablePr(v.closingPr) === null);
  const parts = [`\n${undeclared.length} row(s) closed since ${PROVENANCE_REQUIRED_FROM} cannot name `
    + `their worker. A branch name identifies the WORK, never the worker.\n`];
  if (remedies.length > 0) {
    parts.push(`\n  ${remedies.length} closed by a merged pull request carrying no session label. This `
      + `verdict is read off the PULL REQUEST's labels, so labelling the pull request -- and nothing `
      + `done to the row -- is what the next audit will read:\n`, ...remedies);
  }
  if (unrecoverable.length > 0) {
    parts.push(`\n  ${unrecoverable.length} closed with no merged pull request declaring them at all, so `
      + `there is nothing to label and no command recovers this: ${unrecoverable.map((v) => `#${v.number}`).join(", ")} `
      + `need somebody who knows who did the work to record it on the row.\n`);
  }
  return parts.join("");
}

/**
 * The closing pull request that could carry the label this check reads, or `null` when there is none.
 * This is a second reading of `attributionFor`'s first clause, kept on purpose: its verdict spells both `undeclared` sub-cases with one word, and the repair differs between them. A test runs the two over the same fixtures so they cannot drift.
 * @param pr the closing pull request, when one was read
 */
function labellablePr(pr?: import("./claims/claim-provenance.ts").ClosingPr | null) {
  return pr && pr.merged ? pr : null;
}

/**
 * The rows the provenance check returns as its finding: `undeclared` only. It is its own function, so the count the audit exits with is the count a test reads.
 * @param verdicts the rows with their verdicts
 * @returns the numbers of the rows that are findings
 */
function provenanceFindings(verdicts: ReturnType<typeof provenanceVerdicts>): number[] {
  return verdicts.filter((v) => v.verdict === "undeclared").map((v) => v.number);
}

type ClosedPr = { number: number, mergedAt: string | null };
type ClosedIssue = { number: number, title: string, closedAt: string, stateReason: string | null };

type SoleUnmergedCloserRow = { number: number, title: string, closedAt: string, closedBy: number };

/**
 * Reports closed rows that rest on a pull request that never merged, with nothing else closing them.
 * It reads the closed-unmerged pull request's own closing references, because the issue's side silently drops a stale never-merged closer and would hide the row.
 * The report states the fact, never the conclusion, since the work may have shipped elsewhere; the reopen itself is a ruling for a person.
 */
function reportSoleUnmergedCloser() {
  const unmergedPrs = fetchClosedUnmergedPrs();
  const prNumbers = unmergedPrs.map((p) => p.number);
  const closingRefsByPr = fetchClosingIssueRefs(prNumbers);
  const referencedIssues = [...new Set([...closingRefsByPr.values()].flat())];
  if (referencedIssues.length === 0) {
    process.stdout.write(`OK  ${prNumbers.length} closed, unmerged PR(s) checked, none declares a `
      + `closing issue\n`);
    return 0;
  }
  const closedIssues = fetchClosedCompletedIssues().filter((i) => referencedIssues.includes(i.number));
  const mergedRefsByIssue = fetchClosingPrRefs(referencedIssues);
  const flagged = soleUnmergedCloserRows(closedIssues, closingRefsByPr, mergedRefsByIssue);
  if (flagged.length === 0) {
    process.stdout.write(`OK  ${referencedIssues.length} row(s) named by a closed-unmerged PR checked, `
      + `every one is also recognised as closed by a merged PR\n`);
    return 0;
  }
  for (const row of flagged) {
    process.stdout.write(`REOPEN  ${rowName(row.number)} "${row.title}" was closed by PR #${row.closedBy}, which `
      + `never merged, and no other PR is currently recognised as closing it -- closed ${row.closedAt}. `
      + `The work may have shipped elsewhere; this check cannot see that, only that this closing reference `
      + `did not.\n`);
  }
  process.stderr.write(`\n${flagged.length} closed row(s) rest on a PR that never merged, with nothing `
    + `else currently closing them -- \`gh issue reopen\` is the ruling, run by a person: this audit `
    + `reports the debris, it does not act on the tracker.\n`);
  return flagged.length;
}

/**
 * Pure: which CLOSED issues were declared closed by a PR that never merged, with no OTHER PR currently
 * recognised as closing them?
 *
 * `mergedRefsByIssue` (from `fetchClosingPrRefs`, the issue's own `closedByPullRequestsReferences`) is
 * the "no LATER MERGED PR references the row" half -- if GitHub still shows a merged closer for this
 * issue, the row is NOT a candidate, whether or not an earlier, abandoned PR also once claimed it (#159
 * and #132's real shape: their own field shows the PR that actually shipped the work, not the one this
 * audit's naive population would have quoted). An issue absent from `unmergedClosingRefsByPr`'s reversed
 * index -- no closed-unmerged PR ever named it at all -- is out of this check's population entirely; it
 * closed some other way and this check has nothing to say about it.
 *
 * `unmergedClosingRefsByPr` may name more than one PR per issue; "sole closing reference" means exactly
 * one closed-unmerged PR names it AND no merged PR does.
 *
 * @param closedIssues the list of ClosedIssue
 * @param unmergedClosingRefsByPr PR number -> issue numbers it would close
 * @param mergedRefsByIssue issue number -> PRs GitHub currently recognises
 *   as closing it (from `fetchClosingPrRefs`)
 */
function soleUnmergedCloserRows(closedIssues: ClosedIssue[], unmergedClosingRefsByPr: Map<number, number[]>, mergedRefsByIssue: Map<number, ClosingPrRef[]>): SoleUnmergedCloserRow[] {
  const closersByIssue: Map<number, number[]> = new Map();
  for (const [pr, issues] of unmergedClosingRefsByPr) {
    for (const issue of issues) {
      const list = closersByIssue.get(issue) ?? [];
      list.push(pr);
      closersByIssue.set(issue, list);
    }
  }
  const flagged: SoleUnmergedCloserRow[] = [];
  for (const issue of closedIssues) {
    const closers = closersByIssue.get(issue.number);
    if (!closers || closers.length !== 1) continue;
    const hasMergedCloser = (mergedRefsByIssue.get(issue.number) ?? [])
      .some((ref) => ref.state === "MERGED" && ref.mergedAt);
    if (hasMergedCloser) continue;
    flagged.push({ number: issue.number, title: issue.title, closedAt: issue.closedAt, closedBy: closers[0] });
  }
  return flagged;
}

/**
 * The issues a closed, UNMERGED PR declares it would close, queried from the PR's OWN side --
 * `closingIssuesReferences`, never the issue-side `closedByPullRequestsReferences` this file's own
 * `fetchClosingPrRefs` reads for a DIFFERENT question (`readyRowsAlreadyMerged`'s "is a merge already
 * done"), which cannot see a reference from a PR that closed without merging.
 * @param prNumbers the closed, unmerged pull requests to ask about
 * @returns PR number -> the issue numbers it would have closed
 */
function fetchClosingIssueRefs(prNumbers: number[]): Map<number, number[]> {
  return readRefusing(() => hostRows().closingIssueReferencesOf({ repo: codeRepo(), numbers: prNumbers, run: ghRun() }),
    "could not resolve closing issue references -- refusing to guess.").references;
}

/**
 * Every CLOSED PR that never merged -- `mergedAt`, never `merge_commit_sha`, which is populated on both
 * states and would make this list indistinguishable from "every closed PR".
 */
function fetchClosedUnmergedPrs(): ClosedPr[] {
  const parsed = listUntilShort({ what: "closed PRs", repo: codeRepo(), list: pullPages({ state: "closed", fields: ["number", "mergedAt"] }) });
  return parsed
    .map((p) => ({ number: p.number as number, mergedAt: p.mergedAt ?? null }))
    .filter((p) => p.mergedAt === null);
}

const CRITERION_COVERAGE_PATH =
  fileURLToPath(new URL("../../judge/src/criterion-coverage.ts", import.meta.url));

type CoverageDisagreement = { criterion: string, status: string, row: ClosedIssue };

/**
 * Every issue closed `COMPLETED` -- `stateReason`, never bare `state`, because a row closed
 * `NOT_PLANNED` is a decision this check has nothing to say about.
 */
function fetchClosedCompletedIssues(): ClosedIssue[] {
  const parsed = listUntilShort({ what: "closed issues", list: issuePages({ state: "closed", fields: ["number", "title", "closedAt", "stateReason"] }) });
  return parsed.map((i) =>
    ({ number: i.number as number, title: i.title as string, closedAt: i.closedAt as string, stateReason: i.stateReason ?? null }));
}

/**
 * A floor sized below today's count, so a new `reachable` criterion does not fail the check. The failure it guards against is the scan matching nothing, which would report an empty disagreement list as clean.
 */
const MIN_CRITERIA_EXAMINED = 50;

/**
 * Reports criteria that `criterion-coverage.ts` reads as `reachable` while their closed row is completed.
 * The criterion table is read as text, never imported: this file runs under plain `node`, and the package publishes no subpath for it.
 */
function reportCoverageTrackerDisagreement() {
  const source = readFileSync(CRITERION_COVERAGE_PATH, "utf8");
  const statuses = criterionStatusesFromSource(source);
  if (statuses.size < MIN_CRITERIA_EXAMINED) {
    throw new Error(`ready-label-audit: only ${statuses.size} criteria found in ${CRITERION_COVERAGE_PATH} `
      + `-- refusing to report a clean disagreement list having barely read the file. Expected at least `
      + `${MIN_CRITERIA_EXAMINED}.`);
  }
  const closedIssues = fetchClosedCompletedIssues();
  const disagreements = coverageTrackerDisagreements(statuses, closedIssues);
  const noRow = reachableCriteriaWithoutRow(statuses, closedIssues);
  if (noRow.length > 0) {
    process.stdout.write(`NO ROW FOUND  ${noRow.join(", ")} read \`reachable\` and no closed-COMPLETED `
      + `row's title starts with the criterion number -- not evidence either way, just unexamined.\n`);
  }
  if (disagreements.length === 0) {
    process.stdout.write(`OK  ${statuses.size} criteria in criterion-coverage.ts examined, none reads `
      + `\`reachable\` while its own tracker row is closed COMPLETED\n`);
    return 0;
  }
  for (const { criterion, status, row } of disagreements) {
    process.stdout.write(`DISAGREEMENT  ${criterion} reads \`${status}\` in criterion-coverage.ts and `
      + `#${row.number} "${row.title}" is closed COMPLETED -- the two artefacts cannot both be right.\n`);
  }
  process.stderr.write(`\n${disagreements.length} criterion/row pair(s) disagree about whether the rule `
    + `exists -- criterion-coverage.ts is the artefact the rule's own code has to agree with, so it is `
    + `the one to trust; the row's closure is the one to fix.\n`);
  return disagreements.length;
}

/**
 * Pure: every `reachable` criterion for which no closed row matches the title convention.
 * This is a third state, apart from agreeing and disagreeing: the check could not look such a criterion up, so the reader must be told rather than shown a clean result.
 * @param statuses the status of each criterion, by number
 * @param closedIssues the closed issues to match titles against
 */
function reachableCriteriaWithoutRow(statuses: Map<string, string>, closedIssues: ClosedIssue[]): string[] {
  const without = [];
  for (const [criterion, status] of statuses) {
    if (status !== "reachable") continue;
    if (!criterionOwningRow(criterion, closedIssues)) without.push(criterion);
  }
  return without;
}

/**
 * The closed issue that is this criterion's own tracker row, by the convention that a row's title begins with the criterion number. That is a convention and not a GitHub field.
 * It returns `undefined` when no title matches, so "no row found" never reads as "found and it agrees".
 * @param criterion the criterion number, such as `1.2.3`
 * @param closedIssues the closed issues to match titles against
 */
function criterionOwningRow(criterion: string, closedIssues: ClosedIssue[]): ClosedIssue | undefined {
  const prefix = new RegExp(`^${criterion.replace(/\./g, "\\.")}(?:\\s|$)`);
  return closedIssues.find((i) => prefix.test(i.title));
}

/**
 * Pure: every `reachable` criterion whose owning row is closed `COMPLETED`.
 * Only `reachable` means no code exists at all, so only it disagrees with a completed row; `partial` is the file's own answer for work that is partly done.
 * The examined-count floor is asserted by the caller, `reportCoverageTrackerDisagreement`, so this function stays pure.
 * @param statuses the status of each criterion, by number
 * @param closedIssues the closed issues to match titles against
 */
function coverageTrackerDisagreements(statuses: Map<string, string>, closedIssues: ClosedIssue[]): CoverageDisagreement[] {
  const disagreements: CoverageDisagreement[] = [];
  for (const [criterion, status] of statuses) {
    if (status !== "reachable") continue;
    const row = criterionOwningRow(criterion, closedIssues);
    if (!row || row.stateReason !== "COMPLETED") continue;
    disagreements.push({ criterion, status, row });
  }
  return disagreements;
}

/**
 * Pure: every `"N.N.N": { ... status: "word"` pair the criterion table declares, in source order.
 * Comments before `status:` are skipped, since several entries explain the status before the field, so this reads what the object literal assigns, not the first quoted word after the key.
 * @param source the text of `criterion-coverage.ts`
 */
function criterionStatusesFromSource(source: string): Map<string, string> {
  const map: Map<string, string> = new Map();
  const pattern = /"(\d+\.\d+\.\d+)":\s*\{\s*(?:\/\/[^\n]*\n\s*)*status:\s*"(\w[\w-]*)"/g;
  for (const match of source.matchAll(pattern)) {
    map.set(match[1], match[2]);
  }
  return map;
}

/**
 * Reports rows that declare themselves out of release by one of the label and the milestone and not the other.
 * The milestone side is read through the walk, since a hand-set cap goes stale silently once the population passes it. The label side is a connection read.
 */
function reportReleaseDrift() {
  const inMilestone = (milestone: string) => listUntilShort({ what: `out-of-release rows`, list: issuePages({ state: "open", fields: ["number"], milestone }) }) as { number: number }[];
  const labelled: { number: number; }[] = readLabelledRows({ what: "out-of-release rows", label: OUT_OF_RELEASE_LABEL, select: "number" });
  const milestoned = inMilestone(OUT_OF_RELEASE_MILESTONE);
  const { labelOnly, milestoneOnly } = releaseDeclarationDrift(labelled, milestoned);

  if (labelOnly.length === 0 && milestoneOnly.length === 0) {
    process.stdout.write(`OK  ${labelled.length} row(s) carry \`${OUT_OF_RELEASE_LABEL}\` and `
      + `${milestoned.length} are in "${OUT_OF_RELEASE_MILESTONE}" -- the same set\n`);
    return 0;
  }
  for (const rowNumber of labelOnly) {
    process.stdout.write(`RELEASE DRIFT  #${rowNumber} carries \`${OUT_OF_RELEASE_LABEL}\` and is NOT in the `
      + `"${OUT_OF_RELEASE_MILESTONE}" milestone -- invisible to every milestone view, which is the `
      + `state that milestone was created to end\n`);
  }
  for (const rowNumber of milestoneOnly) {
    process.stdout.write(`RELEASE DRIFT  #${rowNumber} is in "${OUT_OF_RELEASE_MILESTONE}" and does NOT `
      + `carry \`${OUT_OF_RELEASE_LABEL}\` -- invisible to \`board-data.ts\`'s \`outOfRelease()\`, which `
      + `reads the label, so the board's out-of-release figure undercounts it\n`);
  }
  process.stderr.write(`\n${labelOnly.length + milestoneOnly.length} row(s) declare themselves out of `
    + `release by one of two fields and not the other. Two expressions of one state with nothing `
    + `comparing them is what let \`ready\` and Ready-Status drift across 16 rows unseen.\n`);
  return 1;
}

/**
 * The label `out-of-release` and the milestone `Out of release` both mean outside every release, and a hand edit can make them disagree.
 * This runs in the nightly audit, not in a test: a test asserting a tracker state would fail an unrelated pull request whenever a row was hand-edited, while this audit already holds the token and reports rather than refuses, which is what drift between two hand-editable fields needs.
 * It is pure, with the two sets passed in, so a test can drive it without reaching GitHub.
 * @param labelled open rows carrying the label
 * @param milestoned open rows in the milestone
 */
function releaseDeclarationDrift(labelled: { number: number; }[], milestoned: { number: number; }[]): { labelOnly: number[]; milestoneOnly: number[]; } {
  const inMilestone = new Set(milestoned.map((row) => row.number));
  const hasLabel = new Set(labelled.map((row) => row.number));
  return {
    labelOnly: labelled.map((r) => r.number).filter((n) => !inMilestone.has(n)).sort((a, b) => a - b),
    milestoneOnly: milestoned.map((r) => r.number).filter((n) => !hasLabel.has(n)).sort((a, b) => a - b),
  };
}

/**
 * The claims both copies of the out-of-release rule must state, each matched by its load-bearing part.
 * `docs/row-filing.md` and the milestone description carry one rule, and two copies with nothing comparing them is the defect this check exists for.
 * Each claim is matched by its load-bearing part, never as a frozen sentence, because the copies differ in punctuation and quotes, and a whole-sentence match would fail on a comma.
 */
const GUIDANCE_CLAIMS: [string, RegExp][] = [
  ["one question", /answers one question/i],
  ["the question itself", /does this block the 20 september publish/i],
  ["not unimportant", /does not mean unimportant/i],
  ["the spelling", /out of release, ready/i],
  ["where importance is said", /importance is said by the ready order/i],
];

const ROW_FILING_DOC = "docs/row-filing.md";

/** Reads both copies, compares them through `guidanceDrift`, and prints what drifted. */
function reportGuidanceDrift() {
  const doc = readRowFilingDoc();
  let description = null;
  try {
    description = hostRows().milestoneDescriptionOf({ repo: trackerRepo(), title: OUT_OF_RELEASE_MILESTONE, run: ghRun() });
  } catch (cause) {
    void cause;
  }
  const drift = guidanceDrift(doc, description);
  if (!drift.readable) {
    process.stdout.write(`  the \`${OUT_OF_RELEASE_MILESTONE}\` milestone description could not be read, so whether it `
      + `still carries ${ROW_FILING_DOC}'s rule is UNKNOWN -- not the same as agreeing with it\n`);
    return 1;
  }
  for (const [where, gone] of [[ROW_FILING_DOC, drift.missingFromDoc],
    [`the \`${OUT_OF_RELEASE_MILESTONE}\` milestone description`, drift.missingFromMilestone]]) {
    for (const claim of gone) {
      process.stdout.write(`  ${where} no longer states "${claim}" -- the other copy still does, so one of `
        + `them has drifted and ${ROW_FILING_DOC} is the one a filer reads\n`);
    }
  }
  return drift.missingFromDoc.length + drift.missingFromMilestone.length;
}

/**
 * The project's filing guidance, read from the project's checkout, which is the home directory of this repository.
 * Counting directories up from `src` broke when a package split moved this file, so the path is anchored to the home checkout instead.
 */
export function readRowFilingDoc() {
  return readFileSync(join(HOME_CHECKOUT, ROW_FILING_DOC), "utf8");
}

/**
 * Which claims each copy of the rule is missing. This is a deletion detector, not a drift detector: a rule deleted from one copy is caught, but a rule reworded is reported as deleted, and a rule inverted is not caught at all.
 * Only comparing meaning would fix both, and that is not available, so the name is the fix. A false red is a real cost, since it reddens the nightly audit until the copies are re-synced; the remedy is to re-sync the copies, never to loosen a pattern.
 * The spelling claim is the least fragile, because both copies quote it and the pattern matches inside the quotes. A red on it means somebody edited the literal a filer is meant to type, so it is acted on first.
 * A null description is unknown, reported as unreadable rather than as drift, because a missing scope or a renamed milestone is a different fault with a different fix.
 * Whitespace is collapsed before matching, because Markdown wraps lines and the milestone description does not. An empty description counts as absent, so it reads as unreadable, not as dropping every claim.
 * @param doc `docs/row-filing.md`'s text
 * @param description the `Out of release` milestone's description
 */
function guidanceDrift(doc: string, description: string | null): { readable: boolean; missingFromDoc: string[]; missingFromMilestone: string[]; } {
  const flat = (text: string) => text.replace(/\s+/g, " ");
  const missing = (text: string) =>
    GUIDANCE_CLAIMS.filter(([, pattern]) => !pattern.test(flat(text))).map(([name]) => String(name));
  const present = typeof description === "string" && description.trim() !== "";
  return {
    readable: present,
    missingFromDoc: missing(doc),
    missingFromMilestone: present ? missing(String(description)) : [],
  };
}

/**
 * Names the rows that state a wait in prose and nowhere a machine can read it, so the gate can see it.
 * It names and never refuses, since a row may legitimately discuss blocking. The remedy is one `gh issue edit --add-blocked-by <n>` or one `Not-before: YYYY-MM-DD` line.
 */
function reportProseBlockers() {
  const issues = fetchIssuesWithWaits();
  const found = proseBlockers(issues);
  for (const { number, quote } of found) {
    process.stdout.write(`  ${rowName(number)}: "${quote}" -- stated in prose, invisible to the gate\n`);
  }
  process.stdout.write(`waits stated in prose: ${found.length} of ${issues.length} open row(s)`
    + `${found.length > 0 ? " -- record each as `--add-blocked-by` or `Not-before:`, or say it is only discussion" : ""}\n`);
  return found.length;
}

/**
 * Reads the open rows with the two fields a wait can live in, which `fetchIssues` does not carry.
 * It is read through `listUntilShort`, not a hand-set limit, because a hand-set cap goes dark silently once the population passes it. Each row carries only the fields this read asks for.
 */
function fetchIssuesWithWaits() {
  return listUntilShort({ what: "open issues with waits", list: issuePages({ state: "open", fields: ["number", "body", "blockedBy"] }) }) as { number?: number; body?: string; blockedBy?: { totalCount?: number } }[];
}

export const UMBRELLA_EDGE_REFUSED_FROM = "2026-10-08T00:00:00Z";

type RowWithEdges = { number: number, body?: string, labels?: ({ name?: string } | string)[], blockedBy?: { nodes?: { number?: number, state?: string }[] } };

/**
 * Names the edges onto a multi-done-when row that were added after the filing tool began to refuse them. The remedy is a `Waiting-for:` line or `Waits-on-done-when:`.
 */
function reportNewUmbrellaEdges() {
  const rows = listUntilShort({ what: "open rows with edges", list: issuePages({ state: "open", fields: ["number", "body", "labels", "blockedBy"] }) }) as RowWithEdges[];
  const found = newUmbrellaEdges({ rows, addedAt: edgeAddedAt });
  for (const { holder, blocker, doneWhens, addedAt } of found) {
    process.stdout.write(`  ${rowName(holder)}: blocked-by ${rowName(blocker)} (${doneWhens} done-whens) added ${addedAt} names no done-when and no Waiting-for condition\n`);
  }
  return found.length;
}

/**
 * The newest `blocked_by_added` event of this edge in the holder's timeline.
 * @param holder the row that is blocked
 * @param blocker the row that blocks it
 * @returns when the edge was added
 */
function edgeAddedAt(holder: number, blocker: number): string {
  const added = hostRows().blockedByAddedAtOf({ repo: trackerRepo(), holder, blocker, run: ghRun() });
  if (added === null) throw new Error(`#${holder}'s timeline has no blocked_by_added event for #${blocker}, so when the edge was added is not known`);
  return added;
}

/**
 * The edges onto a multi-done-when row that were added on or after `UMBRELLA_EDGE_REFUSED_FROM`, the instant the filing tool began to refuse them. Earlier edges are the gate's to report, not refused retroactively.
 * An edge whose date cannot be read throws, since an unknown date is a check that did not answer, never a pass.
 * @param given the rows and the date reader
 * @param given.rows the open rows, each with its body, labels and blockers
 * @param given.addedAt when the edge from the holder to the blocker was added
 */
export function newUmbrellaEdges({ rows, addedAt }: { rows: RowWithEdges[]; addedAt: (holder: number, blocker: number) => string; }): { holder: number; blocker: number; doneWhens: number; addedAt: string; }[] {
  const bodyOf = new Map(rows.map((row) => [row.number, row.body ?? ""]));
  const isReady = (row: RowWithEdges) => (row.labels ?? []).some((label) => (typeof label === "string" ? label : label.name) === READY_LABEL);
  return rows.filter(isReady).flatMap((row) => (row.blockedBy?.nodes ?? []).flatMap((node) => {
    const blocker = Number(node.number);
    const open = String(node.state ?? "OPEN").toUpperCase() === "OPEN" && bodyOf.has(blocker);
    const edge = open ? umbrellaEdge({ holderBody: row.body ?? "", blocker: { number: blocker, body: (bodyOf.get(blocker) as string) } }) : null;
    const when = edge ? addedAt(row.number, blocker) : "";
    return edge && when >= UMBRELLA_EDGE_REFUSED_FROM ? [{ holder: row.number, blocker, doneWhens: edge.doneWhens, addedAt: when }] : [];
  }));
}

/**
 * The checks, in the order they run. A list rather than hand-written try blocks, so that a check which cannot ask its question does not silence the checks after it.
 * The annotation keeps the element type fixed, so the destructure at the call site still narrows.
 * `state labels` exists because a row can carry other labels and still have no state; `half-promoted rows` is the opposite defect to `rows no cause can reach`.
 * `unclaimable ready rows` catches a ready row whose template a claim would refuse, and `status vs ready label` is the only check that compares a label with the board Status.
 */
export const CHECKS: [string, () => number][] = [
  ["open issues", reportMutexViolations],
  ["hand claims", reportHandClaims],
  ["labelless rows", reportLabelless],
  ["state labels", reportStateLabels],
  ["declined rows", reportStrandedByIncompleteDecline],
  ["closed issues", reportClosedDebris],
  ["board membership", reportAbsentFromBoard],
  ["closing PR references", reportAlreadyMerged],
  ["claim activity", reportDeadClaims],
  ["closed-row provenance", reportUnattributableClosedRows],
  ["closing PR never merged", reportSoleUnmergedCloser],
  ["coverage vs tracker", reportCoverageTrackerDisagreement],
  ["release declaration", reportReleaseDrift],
  ["filing guidance", reportGuidanceDrift],
  ["waits stated in prose", reportProseBlockers],
  ["edges onto umbrella rows", reportNewUmbrellaEdges],
  ["rows no cause can reach", reportInvisibleRows],
  ["half-promoted rows", reportBothBoardLabels],
  ["unclaimable ready rows", reportUnclaimableReadyRows],
  ["status vs ready label", reportStatusLabelDisagreements],
];

/**
 * The checks that read a source this file does not choose, each with its reason, so that skipping one for a keyed tracker is a said skip and never a quiet none.
 * A keyed tracker gets them when those readers take a repository; until then they are not run for it, and they are not counted as clean for it.
 */
const PRIMARY_ONLY: ReadonlyMap<string, string> = new Map([
  ["board membership", "board-snapshot.ts reads the primary project's board only"],
  ["status vs ready label", "board-snapshot.ts reads the primary project's board only"],
  ["closed-row provenance", "claim-provenance.ts reads the primary repository's event log only"],
  ["coverage vs tracker", "criterion-coverage.ts is the product's criterion table"],
  ["release declaration", "the release milestone is the product's"],
  ["filing guidance", "the release milestone is the product's"],
]);

/**
 * Runs every check and sets the exit code. Only an unexplained refusal exits 2; a findings count exits 1.
 * The named credential gap is stated as partial and never fails the job, since no agent here can grant it.
 */
function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "ready-label-audit" });
  const { findings, refused, notRun, skipped, total } = auditTrackers(trackersOf());
  const partial = refused.length + notRun.length;
  if (partial > 0) {
    const clauses: string[] = [];
    if (notRun.length > 0) {
      clauses.push(`${notRun.length} could not run for #546's one named, ungrantable credential gap: `
        + `${notRun.join(", ")}`);
    }
    if (refused.length > 0) {
      clauses.push(`${refused.length} refused for an unexplained reason: ${refused.join(", ")}`);
    }
    process.stderr.write(`\n${partial} of ${total} check(s) did not answer -- ${clauses.join("; ")}. `
      + `The count above is a PARTIAL audit and must not be read as a clean one -- an unasked question `
      + "and a question answered `none` are different states.\n");
  }
  if (skipped.length > 0) {
    process.stderr.write(`\n${skipped.length} check(s) were NOT RUN for a keyed tracker, because the reader each one uses is aimed at the primary project: ${skipped.join(", ")}. `
      + "They are not counted as clean for it.\n");
  }
  if (refused.length > 0) {
    process.exitCode = 2;
    return;
  }
  if (findings > 0) process.exitCode = 1;
}

/**
 * Runs the checks once per declared tracker. With one tracker nothing is added to the output. With several, each tracker's checks follow a heading and every check is named with its tracker, so a read that fails on one is reported for that tracker and the others' findings still count.
 * A check in `PRIMARY_ONLY` is said to be not run for a keyed tracker and listed in `skipped`.
 * @param scopes the trackers to audit
 * @param options the checks to run
 * @param options.checks the checks to run, `CHECKS` by default
 */
export function auditTrackers(scopes: AuditScope[], { checks = CHECKS }: { checks?: [string, () => number][]; } = {}): { findings: number; refused: string[]; notRun: string[]; skipped: string[]; total: number; } {
  const several = scopes.length > 1;
  const result: { findings: number; refused: string[]; notRun: string[]; skipped: string[]; total: number; } = { findings: 0, refused: [], notRun: [], skipped: [], total: checks.length * scopes.length };
  for (const [position, scope] of scopes.entries()) {
    const suffix = several || scope.key !== "" ? ` (${scope.key === "" ? scope.repo : scope.key})` : "";
    if (several) process.stdout.write(`${position > 0 ? "\n" : ""}== tracker ${scope.key === "" ? "(primary)" : scope.key} -- ${scope.repo} ==\n`);
    checks.forEach(([what, check], index) => {
      if (index > 0) process.stdout.write("\n");
      const reason = scope.key === "" ? undefined : PRIMARY_ONLY.get(what);
      if (reason !== undefined) {
        process.stdout.write(`NOT RUN  ${what}${suffix}: ${reason}\n`);
        result.skipped.push(`${what}${suffix}`);
        return;
      }
      result.findings += inScope(scope, () => runCheck(`${what}${suffix}`, check, result.refused, result.notRun));
    });
  }
  return result;
}

/**
 * Runs one check. A check that throws could not ask its question, so it is a refusal and never a clean zero.
 * The one named credential gap (#546) goes to `notRun` instead, because a job red on a capability nobody can grant teaches everyone to ignore it. Every other throw stays a refusal.
 * @param what the check's label, printed with its outcome
 * @param check the check to run
 * @param refused the list that unexplained failures join
 * @param notRun the list that the named credential gap joins
 */
function runCheck(what: string, check: () => number, refused: string[], notRun: string[] = []) {
  try {
    return check();
  } catch (error) {
    const message = (error as Error).message;
    if (isProjectsCredentialGap(message)) {
      process.stderr.write(`NOT RUN ${what}: ${message} -- a named credential is absent (#546); only a `
        + "human can widen it, so this is counted apart from a genuine refusal.\n");
      notRun.push(what);
      return 0;
    }
    process.stderr.write(`COULD NOT AUDIT ${what}: ${message}\n`);
    refused.push(what);
    return 0;
  }
}

/**
 * Whether a check's error is the one named credential gap: GitHub answers a missing project and a project this token cannot see with the same "could not resolve" wording, and the project exists, so a failure naming `ProjectV2` is that gap.
 * The match is case-insensitive, because GitHub spells the type name `ProjectV2` in one failure and the field path `user.projectV2` in another. It is not widened further, since a broader match would turn a real, unexplained refusal into a silent skip.
 * It is tested against a captured real message, never a written one.
 * @param message the error message to classify
 */
function isProjectsCredentialGap(message: string): boolean {
  return /projectv2/i.test(message);
}

/**
 * Runs `read` with `scope` active, then restores the scope that was active before.
 * @template T
 * @param scope the tracker the read is about
 * @param read the read to run
 * @returns what `read` returns
 */
function inScope<T>(scope: AuditScope, read: () => T): T {
  const outer = activeScope;
  activeScope = scope;
  try {
    return read();
  } finally {
    activeScope = outer;
  }
}

/**
 * The trackers this run audits: every declared tracker, each with the code repository of the same key. A tracker with no code repository of its own is read for pull requests in its own repository, where its rows' closing references resolve.
 * @param declaration the declared trackers and code repositories, injected by a test
 * @param declaration.tracker the trackers, each with `key` and `repo`
 * @param declaration.code the code repositories, each with `key` and `repo`
 */
export function trackersOf(declaration: { tracker: readonly { key: string; repo: string; }[]; code: readonly { key: string; repo: string; }[]; } = homeProjectDeclaration()): AuditScope[] {
  return declaration.tracker.map(({ key, repo }) => ({ key, repo, codeRepo: declaration.code.find((code) => code.key === key)?.repo ?? repo }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
