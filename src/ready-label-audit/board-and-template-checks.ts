/**
 * The checks that compare a row with the Project board, and the `ready` rows that row-claim would refuse for a missing template section.
 */
import { fetchBoardItems, PROJECT_NUMBER } from "../board/board-snapshot.ts";
import { REQUIRED_FIELDS, missingTemplateFields, templateFieldsReason } from "../row-claim/template-fields-rule.ts";
import { READY_LABEL } from "../claims/claim-labels.ts";
import { BACKLOG_LABEL } from "../project/project-vocabulary.ts";
import { fetchOpenIssuesChecked, fetchReadyRowsWithBodies, rowName } from "./tracker-walk.ts";
import type { LabelledIssue, ReadyRowWithBody } from "./tracker-walk.ts";
import type { BoardItemStatus, StatusLabelDisagreement, UnclaimableReadyRow } from "./board-and-template-checks.types.ts";

/**
 * The Project Status option that says the same thing as the `ready` label, the name `row-file.ts` writes on a promotion.
 * It is restated rather than imported, because `row-file.ts` runs an act on import; this only has to match what the board offers.
 */
const READY_STATUS = "Ready";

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
export function reportStatusLabelDisagreements() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const rows = statusLabelDisagreements(issues, fetchBoardItems());
  if (rows.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, every board Status `
      + `agrees with the \`${READY_LABEL}\` label\n`);
    return 0;
  }
  printStatusLabelDisagreements(rows);
  return rows.length;
}

function printStatusLabelDisagreements(rows: ReturnType<typeof statusLabelDisagreements>) {
  for (const { number, title, status, labels, kind } of rows) {
    process.stdout.write(`STATUS/LABEL DISAGREE  #${number} "${title}" -- Status \`${status}\`, labels `
      + `[${labels.join(", ")}] -- ${statusLabelRemedy(number, kind)}\n`);
  }
  process.stderr.write(`\n${rows.length} open row(s) have a board Status and a \`${READY_LABEL}\` label that `
    + `say different things, so one of the two is wrong. The remedy for each row is printed with it.\n`);
}

/**
 * What to do about each kind. An interrupted promotion has one right answer, to finish it; the two hand-moved kinds have two readings, and only whoever moved the field knows which is right, so both are printed.
 * `--promote` writes the Status and every label together and is idempotent, though it refuses a claimed row.
 * @param number the row's issue number
 * @param kind one of `STATUS_LABEL_KINDS`
 */
function statusLabelRemedy(number: number, kind: string) {
  if (kind === STATUS_LABEL_KINDS.INTERRUPTED_PROMOTION) return interruptedPromotionRemedy(number);
  if (kind === STATUS_LABEL_KINDS.STATUS_READY_LABEL_ABSENT) return readyLabelAbsentRemedy(number);
  return readyLabelElsewhereRemedy(number);
}

function interruptedPromotionRemedy(number: number) {
  return `an INTERRUPTED PROMOTION -- the act moves the Status first and writes the labels second, and the `
    + `label write did not land. Finish it: ${promoteCommand(number)} (idempotent)`;
}

function readyLabelAbsentRemedy(number: number) {
  return `a field moved by hand, and TWO READINGS: if the row IS ready, ${promoteCommand(number)}; if it is NOT, move the `
    + `Status back to the column its labels describe`;
}

function readyLabelElsewhereRemedy(number: number) {
  return `a field moved by hand, and TWO READINGS: if the row IS ready, ${promoteCommand(number)}; if it is NOT, remove `
    + `\`${READY_LABEL}\` and put the labels back to what the Status says`;
}

function promoteCommand(number: number) {
  return `\`pnpm run row-file --promote=${number} --session=<you>\``;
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
// eslint-disable-next-line unicorn/prefer-default-parameters -- either list can be null from a refused read, and a default parameter only replaces undefined
function statusLabelDisagreements(issues: LabelledIssue[], boardItems: BoardItemStatus[]): StatusLabelDisagreement[] {
  const openByNumber = new Map((issues ?? []).map((i) => [Number(i.number), i]));
  const found: StatusLabelDisagreement[] = [];
  const items = boardItems ?? [];
  for (const { number, status } of items) {
    const row = statusLabelRowFor(number === null ? undefined : openByNumber.get(number), status);
    if (row !== null) found.push(row);
  }
  return found.toSorted((a, b) => a.number - b.number);
}

function statusLabelRowFor(issue: LabelledIssue | undefined, status: string | null) {
  if (issue === undefined || status === null) return null;
  const labels = (issue.labels ?? []).map(String);
  const kind = statusLabelKind(status, labels);
  if (kind === null) return null;
  return { number: Number(issue.number), title: String(issue.title ?? ""), status, labels, kind };
}

/**
 * @param status the board Status, not null
 * @param labels the row's label names
 * @returns one of `STATUS_LABEL_KINDS`, or `null` when the two agree
 */
function statusLabelKind(status: string, labels: string[]): string | null {
  const isLabelSaysReady = labels.includes(READY_LABEL);
  const isStatusSaysReady = status === READY_STATUS;
  if (isStatusSaysReady && !isLabelSaysReady) {
    return labels.includes(BACKLOG_LABEL)
      ? STATUS_LABEL_KINDS.INTERRUPTED_PROMOTION : STATUS_LABEL_KINDS.STATUS_READY_LABEL_ABSENT;
  }
  if (isLabelSaysReady && !isStatusSaysReady) return STATUS_LABEL_KINDS.LABEL_READY_STATUS_ELSEWHERE;
  return null;
}

/** Reports every open `ready` row that `row-claim` would refuse for a missing template section. */
export function reportUnclaimableReadyRows() {
  const rows = fetchReadyRowsWithBodies();
  const found = unclaimableReadyRows(rows);
  if (found.length === 0) {
    process.stdout.write(`OK  ${rows.length} open \`${READY_LABEL}\` row(s) checked, every one states `
      + `${REQUIRED_FIELDS.join(", ")} -- none would be refused at claim\n`);
    return 0;
  }
  printUnclaimableReadyRows(found, rows.length);
  return found.length;
}

function printUnclaimableReadyRows(found: ReturnType<typeof unclaimableReadyRows>, total: number) {
  for (const { number, title, missing, reason } of found) {
    process.stdout.write(`UNCLAIMABLE  ${rowName(number)} "${title}" -- carries \`${READY_LABEL}\` and is missing `
      + `${missing.length > 0 ? missing.join(", ") : `a section the rule refused for (${reason})`}, so the gate `
      + `offers it and \`row-claim\` refuses it: the claimant pays a turn for a defect in somebody else's `
      + `filing\n`);
  }
  process.stdout.write(`unclaimable ready rows: ${found.length} of ${total} open \`${READY_LABEL}\` `
    + `row(s)\n`);
  warnUnclaimableReadyRows(found.length);
}

function warnUnclaimableReadyRows(count: number) {
  process.stderr.write(`\n${count} \`${READY_LABEL}\` row(s) would be refused at claim. Add each `
    + `missing \`## <Field>\` section with real content -- the row is not wrong to be Ready once it says what a `
    + `worker would run, and removing \`${READY_LABEL}\` instead hides the defect rather than fixing it.\n`);
}

/**
 * Open `ready` rows that `row-claim` would refuse for a missing template section.
 * Which sections are required is not restated here: the verdict and the names both come from the rule module, and a second copy would drift. If the two ever disagree, the row is still reported, with the rule's own sentence.
 * A hand promotion is three label writes that no act mediates, so nothing else checks the template for it.
 * It is its own population, not folded into the mutex or debris checks, because its remedy is adding a section, not removing a label.
 * @param rows the open `ready` rows, with their bodies
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- rows can be null from a refused read, and a default parameter only replaces undefined
function unclaimableReadyRows(rows: ReadyRowWithBody[]): UnclaimableReadyRow[] {
  return (rows ?? [])
    .filter((row) => (row.labels ?? []).includes(READY_LABEL))
    .map(unclaimableRowOf)
    .filter((found) => found !== null);
}

/**
 * The reason a `ready` row fails the template, with the sections it lacks, or null when it passes.
 * @param row the open `ready` row, with its body
 */
function unclaimableRowOf(row: ReadyRowWithBody): UnclaimableReadyRow | null {
  const number = Number(row.number);
  const reason = templateFieldsReason(row.body ?? "", number);
  if (reason === null) return null;
  return { number, title: String(row.title ?? ""), missing: missingTemplateFields(row.body ?? ""), reason };
}

/**
 * Reports open rows with no item on the Project board. Neither a label check nor a Status check can see such a row, since there is no item to read a Status from.
 * It covers every open row, not only `ready` ones.
 */
export function reportAbsentFromBoard() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const missing = openRowsAbsentFromBoard(issues, boardRowNumbersOf(fetchBoardItems()));
  if (missing.length === 0) {
    process.stdout.write(`OK  ${issues.length} of ${reportedCount} open issue(s) checked, every one has `
      + `an item on Project ${PROJECT_NUMBER}\n`);
    return 0;
  }
  printAbsentRows(missing);
  return missing.length;
}

function boardRowNumbersOf(items: ReturnType<typeof fetchBoardItems>) {
  return new Set(
    (items.map((i) => i.number).filter((n) => n !== null) as number[]),
  );
}

function printAbsentRows(missing: LabelledIssue[]) {
  for (const { number, title } of missing) {
    process.stdout.write(`ABSENT  #${number} "${title}" -- open, and not on the board at all\n`);
  }
  process.stderr.write(`\n${missing.length} open row(s) have no Project item -- Project ${PROJECT_NUMBER} `
    + `is the view the chairman reads, and a row off it is invisible there.\n`);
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
