/**
 * Which test titles a change loses, and whether the pull request's body says so (HEY-356). PURE.
 *
 * Titles are COUNTED over the whole tree, so one that moved to another file is matched there, and one of two copies removed is one title gone.
 * A title that is not a plain string is matched by its source text. A change to such a title, like a rewording of a plain one, reads as gone, unless its file still holds the old text: the check cannot tell it from a removal.
 * A missing title whose text its file still holds is not called gone: the check asks whether it is still a test, since a commented-out one looks the same. It is counted with the rest.
 */
import type { Title } from "./read-titles.types.ts";
import { stillWritten } from "./still-written.ts";
import type { Fall, Missing, Scan, Shown, TitleKey, Verdict, VerdictChange } from "./test-titles.types.ts";

const DECLARATION = "Tests-removed:";
const WHY_PLACEHOLDER = "<why>";
const COUNT_AND_WHY = /^\s*(\d+)\s*(?:--|—|–)\s*(\S.*)$/;
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;

/**
 * The verdict on a change's titles and the pull request's body.
 * @param change what is judged
 * @param change.base the titles of the files that differ, before
 * @param change.head their titles after
 * @param change.written the text of each head file that differs, by path
 * @param change.body the pull request's body, empty when there is none
 * @returns every missing title, a note for each fall, and last the line that says why it is green or red
 */
export function verdictOf(change: VerdictChange): Verdict {
  const { base, head, written, body } = change;
  const missing = missingTitles(base, head);
  const kept = stillWritten(missing, written);
  const found = [
    ...missing.map((title) => `${kept.has(title) ? "still written" : "gone"}: ${title.path}: ${title.plain ? "" : "(not a plain string) "}${oneLine(title.text)}`),
    ...fallenFiles(base, head).map((fall) => `note: ${fall.path}: titles that are not plain strings fell from ${fall.before} to ${fall.after}`),
  ];
  const { ok, lines } = judge({ gone: missing.length - kept.size, written: kept.size }, declarationLines(body));
  return { ok, lines: [...found, ...lines] };
}

const oneLine = (text: string): string => text.replaceAll(/\r?\n/g, String.raw`\n`);

const keyOf = (title: Title): string => JSON.stringify([title.plain, title.text]);

const placeOf = (title: Title): string => JSON.stringify([title.path, keyOf(title)]);

/**
 * The titles a change misses, gone or still written, one entry for each copy lost, each naming a file that holds fewer of it than it did.
 * What the files lost, less what files gained under the same title (a move), is what the tree lost.
 * @param base the entries before
 * @param head the entries after
 * @returns the lost entries, by path
 */
export function missingTitles(base: readonly Title[], head: readonly Title[]): Title[] {
  const lostByItsFile = unmatched(base, head, placeOf);
  const gainedByItsFile = unmatched(head, base, placeOf);
  return unmatched(lostByItsFile, gainedByItsFile, keyOf).toSorted((a, b) => a.path.localeCompare(b.path));
}

/**
 * The entries of `titles` that `others` has no copy left to match, each of `others` matching one.
 * @param titles the entries to match
 * @param others the entries that match them
 * @param key what two entries share to match
 * @returns the unmatched entries, in their order
 */
function unmatched(titles: readonly Title[], others: readonly Title[], key: TitleKey): Title[] {
  const unused = countBy(others, key);
  return titles.filter((title) => {
    const copies = unused.get(key(title)) ?? 0;
    unused.set(key(title), copies - 1);
    return copies <= 0;
  });
}

/**
 * How many entries each key has.
 * @param titles the entries
 * @param key what one entry is counted under
 * @returns the counts
 */
function countBy(titles: readonly Title[], key: TitleKey): Map<string, number> {
  const counts = new Map<string, number>();
  for (const title of titles) counts.set(key(title), (counts.get(key(title)) ?? 0) + 1);
  return counts;
}

/**
 * The files whose number of titles that are not plain strings fell. A move lowers it too, so this is a note and never fails the check.
 * @param base the entries before
 * @param head the entries after
 * @returns the falls, by path
 */
export function fallenFiles(base: readonly Title[], head: readonly Title[]): Fall[] {
  const perFile = (titles: readonly Title[]): Map<string, number> => countBy(titles.filter((title) => !title.plain), (title) => title.path);
  const after = perFile(head);
  return [...perFile(base)]
    .map(([path, before]) => ({ path, before, after: after.get(path) ?? 0 }))
    .filter((fall) => fall.after < fall.before)
    .toSorted((a, b) => a.path.localeCompare(b.path));
}

/**
 * The body's lines that start with `Tests-removed:`, outside code fences and HTML comments.
 * @param body the pull request's body
 * @returns the lines, trimmed at their end
 */
export function declarationLines(body: string): readonly string[] {
  let scan: Scan = { fence: "", inComment: false, found: [] };
  for (const line of body.split(/\r?\n/)) scan = scanLine(scan, line);
  return scan.found;
}

function scanLine(scan: Scan, line: string): Scan {
  const marker = scan.inComment ? "" : FENCE.exec(line)?.[1] ?? "";
  if (scan.fence !== "") return marker.startsWith(scan.fence) && line.trim() === marker ? { ...scan, fence: "" } : scan;
  return marker === "" ? scanProse(scan, line) : { ...scan, fence: marker };
}

function scanProse(scan: Scan, line: string): Scan {
  const { text, inComment } = scan.inComment ? insideComment(line) : outsideComment(line);
  const found = text.startsWith(DECLARATION) ? [...scan.found, text.trimEnd()] : scan.found;
  return { ...scan, inComment, found };
}

/**
 * What is shown of a line that starts outside a comment. A `<!--` inside backticks is text and opens none.
 * @param line the line, or what follows a comment's end on it
 * @returns the shown text
 */
function outsideComment(line: string): Shown {
  const opener = line.matchAll(/`[^`]*`|<!--/g).find((match) => match[0] === "<!--");
  if (opener === undefined) return { text: line, inComment: false };
  const rest = insideComment(line.slice(opener.index + 2));
  return { text: line.slice(0, opener.index) + rest.text, inComment: rest.inComment };
}

/**
 * What is shown of a line that starts inside a comment.
 * @param line the line, or what follows a comment's start on it
 * @returns the shown text
 */
function insideComment(line: string): Shown {
  const end = line.indexOf("-->");
  return end === -1 ? { text: "", inComment: true } : outsideComment(line.slice(end + 3));
}

const green = (line: string): Verdict => ({ ok: true, lines: [`green: ${line}`] });
const red = (...lines: string[]): Verdict => ({ ok: false, lines: [`red: ${lines[0]}`, ...lines.slice(1)] });
const wantedLine = (count: number): string => `${DECLARATION} ${count} -- ${WHY_PLACEHOLDER}`;

const totalOf = ({ gone, written }: Missing): number => gone + written;

/**
 * The verdict on the numbers of titles missing and the body's declarations.
 * @param missing how many titles are gone, and how many are still written
 * @param declarations the body's `Tests-removed:` lines
 * @returns the verdict
 */
function judge(missing: Missing, declarations: readonly string[]): Verdict {
  const [line] = declarations;
  const total = totalOf(missing);
  if (line === undefined) return total === 0 ? green("no test title is gone") : red(askWords(missing), wantedLine(total));
  if (total === 0) return red(`no test title is gone, but the body has a ${DECLARATION} line. Delete it.`);
  return declarations.length > 1 ? red(`the body has ${declarations.length} ${DECLARATION} lines. Keep one: ${wantedLine(total)}`) : judgeLine(missing, line);
}

/** The red line of a change whose body has no declaration, for the titles `missing`. PURE. */
function askWords(missing: Missing): string {
  if (missing.written === 0) return `${countWords(missing)} and the body does not say why. If that is meant, add this line to the pull request body:`;
  const asked = missing.gone === 0 ? "Are they still tests?" : "Are the still written ones still tests?";
  return `${countWords(missing)}. ${asked} The body does not say. Answer in this line of the pull request body, whose count is all ${totalOf(missing)}:`;
}

/** How many titles are `gone` and how many still `written`, in words that call no still-written one gone. PURE. */
function countWords({ gone, written }: Missing): string {
  if (written === 0) return `${gone} test title(s) are gone`;
  const kept = "still written in their files, but no known call registers them";
  return gone === 0 ? `${written} test title(s) are ${kept}` : `${gone} test title(s) are gone and ${written} are ${kept}`;
}

/**
 * The verdict on the one declaration of a change that misses titles.
 * @param missing how many titles are gone, and how many are still written
 * @param line the body's `Tests-removed:` line
 * @returns the verdict
 */
function judgeLine(missing: Missing, line: string): Verdict {
  const total = totalOf(missing);
  const [, count, why] = COUNT_AND_WHY.exec(line.slice(DECLARATION.length)) ?? [];
  if (why === undefined || why === WHY_PLACEHOLDER) return red(`"${line}" does not give a number and a reason. Write: ${wantedLine(total)}`);
  if (Number(count) !== total) return red(wrongCount(Number(count), missing));
  return green(`${countWords(missing)}, and the body says why: ${why}`);
}

/** The red line of a declaration that says `count` for the titles `missing`. PURE. */
function wrongCount(count: number, missing: Missing): string {
  const total = totalOf(missing);
  const said = missing.written === 0 ? `${count} test title(s) are removed, and the check counts ${total}` : `${count}, and the check counts ${total} (${missing.gone} gone, ${missing.written} still written)`;
  return `the body says ${said}. Write: ${wantedLine(total)}`;
}