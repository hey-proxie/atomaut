/**
 * The duplicate question of the board-truth audit: an open row that reads as a twin of another row, and an open row that a completed row supersedes.
 */

import { DUPLICATE_SIMILARITY, QUESTIONS, type BoardFacts, type BoardRow, type Finding } from "./board-truth-shapes.ts";
import { finding, ownerOf } from "./row-readings.ts";

/** The fewest words a title needs before the similarity above can make two rows the same. */
const DUPLICATE_MIN_WORDS = 6;

/**
 * @param title the row's title, or `undefined`
 * @returns the words of the title, lower-cased
 */
export const wordsOf = (title: string | undefined): Set<string> => new Set(String(title ?? "").toLowerCase().match(/[a-z0-9][a-z0-9-]*/g) ?? []);

/**
 * Only the `a11ign/<name>` form is a repository: free prose is not read for one. A trailing `.` is the sentence's, `:` and `,` are not in a name.
 * @param title the row's title, or `undefined`
 */
const reposNamedBy = (title: string | undefined): Set<string> => new Set([...String(title ?? "").toLowerCase().matchAll(/\ba11ign\/([a-z0-9][a-z0-9._-]*)/g)].map((m) => m[1].replace(/\.+$/, "")));

/**
 * The class id of a title of the work gate's one template, `Failure class <id> repeated: ...` (`class-repeat.ts`), lower-cased; `undefined` for any other title.
 * @param title the row's title, or `undefined`
 */
const classRepeatIdOf = (title: string | undefined): string | undefined => /^\s*failure class (\S+) repeated\b/i.exec(String(title ?? ""))?.[1].toLowerCase();

/**
 * The `<repo>#<n>` a switch row's title names after `Switch on the flag of`, lower-cased; `undefined` for any other title.
 * @param title the row's title, or `undefined`
 */
const switchRowRefOf = (title: string | undefined): string | undefined => /^\s*switch on the flag of ([^\s()]+#\d+)/i.exec(String(title ?? ""))?.[1].toLowerCase();

/**
 * The `<function>` a sibling row of the `agent-org stands alone` epic names in `agent-org stands alone (<function>): ...`, lower-cased; `undefined` for any other title.
 * @param title the row's title, or `undefined`
 */
const standsAloneFunctionOf = (title: string | undefined): string | undefined => /^\s*agent-org stands alone \(([^()]+)\):/i.exec(String(title ?? ""))?.[1].trim().toLowerCase();

/**
 * The build a pipeline verify row names: its `Verifies: #n` line or its `<!-- verify-row: build #n -->` marker (`verify-row.ts` writes both). A reader of the body, so a row that names no build is `[]`.
 * @param body the row's body, or `undefined`
 */
const buildsVerifiedBy = (body: string | undefined): number[] => [...String(body ?? "").matchAll(/^\s*Verifies:\s*#(\d+)\b|<!--\s*verify-row:\s*build\s+#(\d+)\s*-->/gim)].map((m) => Number(m[1] ?? m[2]));

/**
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.closedRows the closed rows, or `null` when they were not read
 * @returns the findings
 */
export function duplicates({ openRows, closedRows }: BoardFacts): Finding[] {
  const all = [...openRows, ...(closedRows ?? [])];
  const known = new Map(all.map((row) => [row.number, row]));
  return openRows.flatMap((row) => [...(closedRows === null ? [] : supersededOf(row, known)), ...duplicateOf(row, all)]);
}

/**
 * @param row the open row
 * @param others the rows to compare it with
 */
function duplicateOf(row: BoardRow, others: BoardRow[]): Finding[] {
  const twin = others.find((other) => other.number < row.number && nearDuplicates(row, other));
  return twin ? [finding(row, { question: QUESTIONS.DUPLICATE, field: "state (open)", detail: `title is a near-duplicate of ${twin.state === "CLOSED" ? "closed" : "open"} #${twin.number}`, route: ownerOf(row) })] : [];
}

/**
 * @param row the open row
 * @param other the row it is compared with
 */
function nearDuplicates(row: BoardRow, other: BoardRow): boolean {
  const [rowWords, otherWords] = [wordsOf(row.title), wordsOf(other.title)];
  return rowWords.size >= DUPLICATE_MIN_WORDS && otherWords.size >= DUPLICATE_MIN_WORDS && similarity(rowWords, otherWords) >= DUPLICATE_SIMILARITY && !namesDifferentRepos(row, other) && !namesDifferentFailureClasses(row, other) && !namesDifferentFlags(row, other) && !namesDifferentFunctions(row, other) && !verifiesOrVerifiedBy(row, other);
}

/**
 * A verify row and the build it verifies are two rows: the pipeline files `Verify <build title>` the moment a build closes, with its reading 24 hours out, so its title is the build's plus one word.
 * Closing it as a twin would drop that reading. Either row may be the one that names the other; two rows that merely read alike are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function verifiesOrVerifiedBy(row: BoardRow, other: BoardRow): boolean {
  return buildsVerifiedBy(row.body).includes(other.number) || buildsVerifiedBy(other.body).includes(row.number);
}

/**
 * Two `agent-org stands alone` titles that name different functions are two rows: the epic's rows are filed from two templates, and the function is one or two words of a
 * ~14-word title, so `(trunk)` and `(board report)` share 12 of 15 words (0.80, over `DUPLICATE_SIMILARITY`) and each new sibling re-trips the audit. A title not of the form, or two naming the
 * same function, are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function namesDifferentFunctions(row: BoardRow, other: BoardRow): boolean {
  const [rowFunction, otherFunction] = [standsAloneFunctionOf(row.title), standsAloneFunctionOf(other.title)];
  return rowFunction !== undefined && otherFunction !== undefined && rowFunction !== otherFunction;
}

/**
 * Two switch-row titles that name different flags are two rows: the org files every switch row from one template, so `Switch on the flag of agent-org#1166` and
 * `... of agent-org#1167` share 9 of 11 words (0.82, over `DUPLICATE_SIMILARITY`). Closing one as a twin leaves a shipped flag OFF.
 * A title not of the form, or two naming the same flag, are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function namesDifferentFlags(row: BoardRow, other: BoardRow): boolean {
  const [rowFlag, otherFlag] = [switchRowRefOf(row.title), switchRowRefOf(other.title)];
  return rowFlag !== undefined && otherFlag !== undefined && rowFlag !== otherFlag;
}

/**
 * Two class-repeat titles that carry different class ids are two rows: the gate files every class's row from one template, so `main-red` and `hand-reroute` share 10 of 12
 * words (0.83, over `DUPLICATE_SIMILARITY`). A title not of the form, or two of the same id, are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function namesDifferentFailureClasses(row: BoardRow, other: BoardRow): boolean {
  const [rowClass, otherClass] = [classRepeatIdOf(row.title), classRepeatIdOf(other.title)];
  return rowClass !== undefined && otherClass !== undefined && rowClass !== otherClass;
}

/**
 * Two titles that each name a repository and name different ones are two rows (the six per-repository adoption rows differ in one word of thirty). A title naming none,
 * or two naming the same set, are compared by words alone: a real twin filed twice under one epic is the case the question exists for.
 * @param row the open row
 * @param other the row it is compared with
 */
export function namesDifferentRepos(row: BoardRow, other: BoardRow): boolean {
  const [rowRepos, otherRepos] = [reposNamedBy(row.title), reposNamedBy(other.title)];
  return rowRepos.size > 0 && otherRepos.size > 0 && (rowRepos.size !== otherRepos.size || [...rowRepos].some((name) => !otherRepos.has(name)));
}

/**
 * @param left the words of one title
 * @param right the words of the other
 * @returns words in common over all words
 */
export function similarity(left: Set<string>, right: Set<string>): number {
  const shared = [...left].filter((w) => right.has(w)).length;
  return shared / (left.size + right.size - shared);
}

/**
 * @param row the open row
 * @param known the rows by number
 */
function supersededOf(row: BoardRow, known: Map<number, BoardRow>): Finding[] {
  const named = /^\s*Superseded by\s+#(\d+)/im.exec(row.body ?? "");
  const by = named ? known.get(Number(named[1])) : undefined;
  const isUncompletedClose = !by || by.state !== "CLOSED" || String(by.stateReason ?? "").toUpperCase() !== "COMPLETED";
  if (isUncompletedClose) return [];
  return [finding(row, { question: QUESTIONS.DUPLICATE, field: "state (open)", detail: `\`Superseded by #${by.number}\`, and #${by.number} is closed completed`, route: ownerOf(row) })];
}
