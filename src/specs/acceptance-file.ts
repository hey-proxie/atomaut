
/**
 * It is a leaf: it imports nothing from this package but `scaffold-directories.ts`, so the Region check, `ownedPaths` and B4 can name the directory without dragging the parser in.
 * The `Closes` declaration stays in the body, because GitHub acts on it at merge, so an edit to it still runs the checks.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ACCEPTANCE_SCAFFOLD } from "../host/scaffold-directories.ts";

/** The directory every pull request's acceptance file lives in. A trailing `/` is a directory, as `region-paths.ts` reads an entry. */
export const ACCEPTANCE_DIR = ACCEPTANCE_SCAFFOLD;

/** Printed on every report that read the Acceptance, so a reader of a CI log can tell which source ran. */
export const SOURCE_LABEL = "ACCEPTANCE-SOURCE";

/**
 * The file a branch's NEXT pull request adds when the branch's own file is already on the base: a ticket with numbered steps reuses one branch,
 * so from step 2 on `acceptanceFileForBranch(branch)` is on the default branch and a run can only modify it, which is not an addition. It is the
 * branch's own file when `onBase` does not hold it, else the first of `<stem>-2.md`, `<stem>-3.md`, ... that `onBase` does not hold. The base
 * decides, never a step number: `pr-open` does not reliably know it, and whether a name is free is a fact of the base's tree.
 * @param branch the branch whose pull request adds the file
 * @param onBase the acceptance files the base already holds
 */
export function freeAcceptanceFile(branch: string, onBase: ReadonlySet<string>): string {
  const own = acceptanceFileForBranch(branch);
  if (!onBase.has(own)) return own;
  const stem = own.slice(0, -".md".length);
  let suffix = 2;
  while (onBase.has(`${stem}-${suffix}.md`)) suffix += 1;
  return `${stem}-${suffix}.md`;
}

/**
 * The file a branch's pull request adds: each `/` becomes `~`, so `agent/foo-4415` is `.acceptance/agent~foo-4415.md`. INJECTIVE because
 * `~` cannot appear in a git ref name (`git check-ref-format`), so two branches never share a file.
 * @param branch the branch's name, as git writes it, with its `/` separators
 */
export function acceptanceFileForBranch(branch: string): string {
  return `${ACCEPTANCE_DIR}${branch.replaceAll("/", "~")}.md`;
}

/**
 * THE ONE EXEMPTION (agent-org#519, ADR 0044 row 3; ceo ruled (a) on a11ign#4811): the pull request authors whose BODY is still read as the
 * acceptance source when they add no `.acceptance/` file. Dependabot writes the pull request and its branch and nothing of ours commits to it,
 * so a rule that every pull request adds a file would refuse every dependency bump.
 *
 * The author is the login GitHub records, as `PR_AUTHOR` carries it, in the two spellings it is printed in: `dependabot[bot]` (the REST
 * `user.login`) and `app/dependabot` (what `gh` prints). A person's login holds only letters, digits and hyphens, so neither can be taken.
 * NOTHING the pull request's author writes decides it: not the body, a label or the branch name (`dependabot/npm/...` is a branch anyone can
 * push). Matched whole and case-sensitively, so a near miss is refused and never guessed at.
 *
 * It exempts the SOURCE only: a command read from a Dependabot body goes through the same classifier and allowlist as one read from a file,
 * because `acceptanceReport` is handed the text and does not know where it came from. Adding an entry is a ruling, not an edit.
 */
export const BODY_EXEMPT_AUTHORS: readonly string[] = ["dependabot[bot]", "app/dependabot"];

/**
 * The body is read only for an exempt author, who is carried so the printed line can name it, and a refused source is never read from the body.
 * A refusal has no text, and `author` is as given, or none.
 */
export type AcceptanceSource =
  | { kind: "file", path: string, text: string }
  | { kind: "body", text: string, why: "no-file" | "diff-unreadable", author: string }
  | { kind: "refused", why: "no-file" | "diff-unreadable", author: string | undefined }
  | { kind: "duplicate", paths: string[] };

/**
 * THE READER. `added` is the paths the pull request ADDS (a modified or copied file is not added); `undefined` means the diff could not be
 * read, which is not the same as "adds nothing" and is reported as such. `read` reads one path of the head's tree and its failure
 * propagates: a file the diff says exists and cannot be opened is never read as "none".
 *
 * `author` is the login of the pull request's author (`PR_AUTHOR`), as GitHub reports it and never read from the body, a label or a branch name
 * (agent-org#666). With no added file it decides between the body (an author in `BODY_EXEMPT_AUTHORS`) and a refusal (anyone else, or none given).
 * The file is the source and never the body, because anyone with write access can edit the body after review, and a file changes only with a new head SHA.
 * A file the pull request does not add is never read, so a file already on the base is never run.
 * @param given the pull request's body, its added paths, the reader of one path, and its author
 * @param given.body the pull request's body, read only for an exempt author
 * @param given.added the paths the pull request adds, or `undefined` when the diff could not be read
 * @param given.read reads one path of the head's tree
 * @param given.author the login of the pull request's author, if one was given
 */
export function resolveAcceptanceSource({ body, added, read, author }: { body: string; added: readonly string[] | undefined; read: (path: string) => string; author?: string; }): AcceptanceSource {
  const noFile = (why: "no-file" | "diff-unreadable"): AcceptanceSource =>
    isBodyExemptAuthor(author) ? { kind: "body", text: body, why, author } : { kind: "refused", why, author };
  if (added === undefined) return noFile("diff-unreadable");
  const files = added.filter(isAcceptanceFile).sort();
  if (files.length === 0) return noFile("no-file");
  if (files.length > 1) return { kind: "duplicate", paths: files };
  return { kind: "file", path: files[0], text: read(files[0]) };
}

/**
 * Is `path` a pull request's acceptance FILE: directly in the acceptance directory, as `acceptanceFileForBranch` names one? A path in a folder under
 * it is not, such as `.acceptance/captures/<name>.png`, the board page a worker captures and commits there (HEY-2): it is an acceptance path, never
 * a second acceptance file.
 */
export function isAcceptanceFile(path: string): boolean {
  return isAcceptancePath(path) && !path.slice(ACCEPTANCE_DIR.length).includes("/");
}

/**
 * Is `author` one whose body is read when it adds no file? `undefined` (`PR_AUTHOR` unset: the workflow did not say) is never exempt.
 */
export function isBodyExemptAuthor(author: string | undefined): author is string {
  return author !== undefined && BODY_EXEMPT_AUTHORS.includes(author);
}

/**
 * Is `path` an acceptance file? These are outside every row's Region, `ownedPaths` and B4 BY CONSTRUCTION: each pull request adds one named
 * for its own branch, so a Region that had to list it would be padding, and a refusal over it a false one.
 */
export function isAcceptancePath(path: string): boolean {
  return path.startsWith(ACCEPTANCE_DIR);
}

/**
 * The line that names the source. `body` still begins `ACCEPTANCE-SOURCE: body`, so a count of the pull requests that print it keeps counting
 * the exempt ones, and `none` says WHY nothing was read so a refused author is told what to add.
 * @param source the acceptance source the reader resolved
 */
export function sourceLine(source: AcceptanceSource): string {
  if (source.kind === "file") return `${SOURCE_LABEL}: file ${source.path}`;
  if (source.kind === "duplicate") return `${SOURCE_LABEL}: ${source.paths.length} files (${source.paths.join(", ")})`;
  const unreadable = source.why === "diff-unreadable" ? "the diff could not be read, so no file added under .acceptance/ was found" : "this pull request adds no file under .acceptance/";
  if (source.kind === "body") return `${SOURCE_LABEL}: body (exempt author ${source.author}; ${unreadable}; agent-org#519)`;
  const who = source.author === undefined ? "no author was given" : `its author ${source.author} is not exempt`;
  return `${SOURCE_LABEL}: none (${unreadable} and ${who}, so the body is not read; add .acceptance/<branch with / as ~>.md)`;
}

/**
 * The text the `Acceptance:`-family sections are read from: the file's when there is one, the body's for an exempt author. A duplicate has none,
 * and a refusal has the EMPTY text, never `null` and never the body: the reports that fall back to the body on `null` (`mutation`) must not read
 * a body that was refused as a source, and `acceptanceReport` reads "" as the `ACCEPTANCE: MISSING` it is.
 * @param source the acceptance source the reader resolved
 */
export function sectionsTextOf(source: AcceptanceSource): string | null {
  if (source.kind === "duplicate") return null;
  return source.kind === "refused" ? "" : source.text;
}

/**
 * The default writer: creates `.acceptance/` on first use, relative to the working tree `pr-open` runs in.
 * It lives here and not in `pr-open.ts`, because `org-retro.test.ts` calls it as the writer of the hand-fix ledger and reads the file that names that ledger.
 * @param path the acceptance file to write, under `.acceptance/`
 * @param text the acceptance text the file holds
 */
export function writeAcceptanceFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
