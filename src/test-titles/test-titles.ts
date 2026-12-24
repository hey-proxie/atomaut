/**
 * Which test titles a change loses, and whether the pull request's body says so (HEY-356). PURE.
 *
 * Titles are COUNTED over the whole tree, so one that moved to another file is matched there, and one of two copies removed is one title gone.
 * A title that is not a plain string is matched by its source text. A change to such a title, like a rewording of a plain one, reads as gone: the check cannot tell it from a removal.
 */
import type { Title } from "./read-titles.ts";

/** A file that holds fewer titles that are not plain strings than it did. */
export type Fall = Readonly<{ path: string; before: number; after: number }>;

/** What the check found, and whether it passes. */
export type Verdict = Readonly<{ ok: boolean; lines: readonly string[] }>;

const DECLARATION = "Tests-removed:";
const WHY_PLACEHOLDER = "<why>";
const COUNT_AND_WHY = /^\s*(\d+)\s*(?:--|—|–)\s*(\S.*)$/;
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;

/**
 * The verdict on a change's titles and the pull request's body.
 * @param change what is judged
 * @param change.base the titles of the files that differ, before
 * @param change.head their titles after
 * @param change.body the pull request's body, empty when there is none
 * @returns every missing title, a note for each fall, and last the line that says why it is green or red
 */
export function verdictOf(change: { base: readonly Title[]; head: readonly Title[]; body: string }): Verdict {
  const { base, head, body } = change;
  const gone = goneTitles(base, head);
  const found = [
    ...gone.map((title) => `gone: ${title.path}: ${title.plain ? "" : "(not a plain string) "}${oneLine(title.text)}`),
    ...fallenFiles(base, head).map((fall) => `note: ${fall.path}: titles that are not plain strings fell from ${fall.before} to ${fall.after}`),
  ];
  const { ok, lines } = judge(gone.length, declarationLines(body));
  return { ok, lines: [...found, ...lines] };
}

const oneLine = (text: string): string => text.replace(/\r?\n/g, "\\n");

const keyOf = (title: Title): string => JSON.stringify([title.plain, title.text]);

const placeOf = (title: Title): string => JSON.stringify([title.path, keyOf(title)]);

/**
 * The titles that are gone, one entry for each copy lost, each naming a file that holds fewer of it than it did.
 * What the files lost, less what files gained under the same title (a move), is what the tree lost.
 * @param base the entries before
 * @param head the entries after
 * @returns the lost entries, by path
 */
export function goneTitles(base: readonly Title[], head: readonly Title[]): Title[] {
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
function unmatched(titles: readonly Title[], others: readonly Title[], key: (title: Title) => string): Title[] {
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
function countBy(titles: readonly Title[], key: (title: Title) => string): Map<string, number> {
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

/** Where the reading of a body stands after a line: the open code fence, whether an HTML comment is open, and the declarations seen. */
type Scan = Readonly<{ fence: string; inComment: boolean; found: readonly string[] }>;

/** A line's shown text, and whether an HTML comment is open where the line ends. */
type Shown = Readonly<{ text: string; inComment: boolean }>;

/**
 * The body's lines that start with `Tests-removed:`, outside code fences and HTML comments.
 * @param body the pull request's body
 * @returns the lines, trimmed at their end
 */
export function declarationLines(body: string): readonly string[] {
  return body.split(/\r?\n/).reduce(scanLine, { fence: "", inComment: false, found: [] }).found;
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
  const opener = [...line.matchAll(/`[^`]*`|<!--/g)].find((match) => match[0] === "<!--");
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
const wantedLine = (gone: number): string => `${DECLARATION} ${gone} -- ${WHY_PLACEHOLDER}`;

/**
 * The verdict on the number of titles gone and the body's declarations.
 * @param gone how many titles are gone
 * @param declarations the body's `Tests-removed:` lines
 * @returns the verdict
 */
function judge(gone: number, declarations: readonly string[]): Verdict {
  const [line] = declarations;
  if (line === undefined) {
    return gone === 0 ? green("no test title is gone") : red(`${gone} test title(s) are gone and the body does not say why. If that is meant, add this line to the pull request body:`, wantedLine(gone));
  }
  if (gone === 0) return red(`no test title is gone, but the body has a ${DECLARATION} line. Delete it.`);
  return declarations.length > 1 ? red(`the body has ${declarations.length} ${DECLARATION} lines. Keep one: ${wantedLine(gone)}`) : judgeLine(gone, line);
}

/**
 * The verdict on the one declaration of a change that loses titles.
 * @param gone how many titles are gone
 * @param line the body's `Tests-removed:` line
 * @returns the verdict
 */
function judgeLine(gone: number, line: string): Verdict {
  const [, count, why] = COUNT_AND_WHY.exec(line.slice(DECLARATION.length)) ?? [];
  if (why === undefined || why === WHY_PLACEHOLDER) return red(`"${line}" does not give a number and a reason. Write: ${wantedLine(gone)}`);
  if (Number(count) !== gone) return red(`the body says ${count} test title(s) are removed, and the check counts ${gone}. Write: ${wantedLine(gone)}`);
  return green(`${gone} test title(s) are gone, and the body says why: ${why}`);
}
