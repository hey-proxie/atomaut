// @ts-check
/**
 * This file imports nothing, on purpose: `acceptance-commands.ts` parses `Closes` and hands the rows in, so importing back would make a cycle.
 */
import type { CarriesDefectOptions, ClassDeclaration, ClassLineReading, DefectClassInput, DefectClassReport, DefectsRead, RowLabelReader, RowReference, UnreadableRow } from "./defect-class-line.types.ts";

/** The label `row-file --kind defect` adds and this check reads: one spelling for both. */
export const DEFECT_LABEL = "defect";

const CLASS_LINE = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Class:(?:\*\*|__)?\s*(.*)$/i;
/** `none — <reason>`: an EM DASH and a reason, the shape `Closes: none — <reason>` has. A hyphen does not clear it. */
const NONE_SHAPE = /^none\s+—\s+(\S.*)$/;
/** `<id> — <where else it can occur>; guard: <what stops it everywhere>`: `<id>` is a kebab-case slug, both halves non-empty. */
const CLASS_SHAPE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\s+—\s+(\S.*?)\s*;\s*guard:\s*(\S.*)$/;

/** The spelling every refusal prints, so an author learns the format from the first one. */
export const CLASS_FORMAT = "Class: <id> — <where else it can occur>; guard: <the detector, rule or row # that stops it everywhere>\n"
  + "  Class: none — <reason no class applies>";

/**
 * gh folds label case, so this comparison folds it too.
 * @param label a label name on the row, as gh returned it
 * @param wanted the label name to find, in any case
 */
const isSameLabel = (label: string, wanted: string) => label.toLowerCase() === wanted.toLowerCase();

const rowName = (row: RowReference) => `${row.repo ?? ""}#${row.number}`;

/**
 * THE VERDICT. A body with exactly one well-formed line passes WITHOUT a label read: the read could only change the answer for a body that lacks it.
 * One definition serves CI's acceptance job and `pr-open`, so a body cannot pass one and fail the other.
 * A refused read is UNKNOWN and never a pass, because "could not ask" is not "no defect label".
 * CI's acceptance step has no reader on purpose, so with none the verdict says NOT CHECKED rather than pass.
 * @param given the pull request's body and the rows it closes
 * @param given.body the body text, or null
 * @param given.rows the rows the body's `Closes` names; empty for `Closes: none`, or when that line is missing or malformed, which `closes` refuses in its own words
 * @param given.rowLabels reads a row's label names and throws when the read is refused; absent when the caller cannot ask
 */
export function defectClassReport({ body, rows, rowLabels }: DefectClassInput): DefectClassReport {
  if (rows.length === 0) return { ok: true, line: "CLASS: not required -- the body closes no row" };
  const reading = classLinesIn(body);
  if (reading.declared.length === 1 && reading.malformed.length === 0) return onlyClassLine(reading.declared);
  if (rowLabels === undefined) return notCheckedLine(rows);
  const { defects, unreadable } = readDefects(rows, rowLabels);
  if (defects.length > 0) return { ok: false, line: refusalLine(reading, defects) };
  if (unreadable.length > 0) return unreadableLine(unreadable);
  return { ok: true, line: `CLASS: not required -- ${rows.map(rowName).join(", ")} carries no \`${DEFECT_LABEL}\` label` };
}

function onlyClassLine(declared: ClassDeclaration[]): DefectClassReport {
  const [only] = declared;
  return { ok: true, line: `CLASS: ${only.id}` };
}

function notCheckedLine(rows: RowReference[]): DefectClassReport {
  return { ok: true, line: `CLASS: NOT CHECKED -- no reader of ${rows.map(rowName).join(", ")}'s labels here, so whether it is a defect row is not known` };
}

function unreadableLine(unreadable: UnreadableRow[]): DefectClassReport {
  const which = unreadable.map(({ row, why }) => `${rowName(row)} (${why})`).join(", ");
  return { ok: false, line: `CLASS: UNKNOWN -- could not read the labels of ${which}, so whether this PR closes a defect row is not known. `
    + "That is a refusal, not a pass; retry once GitHub answers." };
}

/**
 * Which of `rows` carry the defect label, and which could not be read. A row is read once.
 * @param rows the rows the body closes
 * @param rowLabels reads a row's label names and throws when the read is refused
 */
function readDefects(rows: RowReference[], rowLabels: RowLabelReader): DefectsRead {
  const defects: RowReference[] = [];
  const unreadable: UnreadableRow[] = [];
  for (const row of rows) if (hasDefectLabel({ row, rowLabels, unreadable })) defects.push(row);
  return { defects, unreadable };
}

function hasDefectLabel({ row, rowLabels, unreadable }: CarriesDefectOptions): boolean {
  try {
    return rowLabels(row).some((label) => isSameLabel(label, DEFECT_LABEL));
  } catch (error) {
    unreadable.push({ row, why: String((error as Error)?.message ?? error).split("\n", 1)[0] });
    return false;
  }
}

/**
 * The refusal text for a body that closes a defect row and does not carry exactly one well-formed `Class:` line.
 * @param reading the body's `Class:` lines, as `classLinesIn` reads them
 * @param reading.declared the lines that parsed, each with its id
 * @param reading.malformed the lines that name the field and miss its shape
 * @param defects the rows that carry the defect label
 */
function refusalLine(reading: ClassLineReading, defects: RowReference[]): string {
  const named = defects.map(rowName).join(", ");
  const count = reading.declared.length + reading.malformed.length;
  if (count === 0) {
    return `CLASS: MISSING -- this PR closes a defect row without the Class line (${named} carries \`${DEFECT_LABEL}\`). Write one:\n  ${CLASS_FORMAT}`;
  }
  if (count > 1) {
    return `CLASS: MALFORMED -- ${count} \`Class:\` lines; a defect row's PR carries exactly one (${named} carries \`${DEFECT_LABEL}\`).\n  ${CLASS_FORMAT}`;
  }
  return `CLASS: MALFORMED -- \`${reading.malformed[0]}\` misses the shape: an em dash, a kebab-case id, and both halves are required `
    + `(${named} carries \`${DEFECT_LABEL}\`).\n  ${CLASS_FORMAT}`;
}

/**
 * Every `Class:` line in a body. `malformed` keeps the lines that NAME the field and miss its shape, so a refusal can quote them and a
 * count never silently drops one.
 * @param body the pull request body; null or undefined reads as empty
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a null body is a pull request body that is empty, not an absent one: a default parameter takes only undefined, so the null needs its own fallback here
export function classLinesIn(body: string | null | undefined): ClassLineReading {
  const declared: ClassDeclaration[] = [];
  const malformed: string[] = [];
  const lines = String(body ?? "").split(/\r\n|\r|\n/);
  for (const line of lines) recordClassLine(line, declared, malformed);
  return { declared, malformed };
}

function recordClassLine(line: string, declared: ClassDeclaration[], malformed: string[]): void {
  const named = CLASS_LINE.exec(line);
  if (!named) return;
  const value = named[1].trim();
  const none = NONE_SHAPE.exec(value);
  const shaped = none ? null : CLASS_SHAPE.exec(value);
  if (none) declared.push({ id: "none", reason: none[1].trim() });
  else if (shaped) declared.push({ id: shaped[1], where: shaped[2].trim(), guard: shaped[3].trim() });
  else malformed.push(line.trim());
}
