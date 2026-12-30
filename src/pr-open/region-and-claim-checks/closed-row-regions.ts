/**
 * The Regions of the rows a body closes: each row's body read, its declared files and the repositories they are in.
 */
import type { ClosesReference } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import type { CodeRepository } from "../../project/project-config.types.ts";
import { splitRegionEntry } from "../../region-paths/region-entries.ts";
import { statedRepository } from "../../row-file/issue-body-and-region-checks/region-repository-refusals.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { messageOf } from "../invocation-arguments.ts";
import type { RegionFailure, RegionRead, RegionRow, RowBodyReader } from "../region-and-claim-checks.types.ts";
import type { RegionAccumulator, RegionPathReads, RegionReads, RepositoryReads, RowRead, RowReads, RowText } from "./closed-row-regions.types.ts";

/**
 * #2617: a row as its body wrote it -- `#7`, or `owner/repo#7` when it named a repository.
 * @param reference the row the body closes, with its repository when it named one
 */
export const referenceName = (reference: ClosesReference): string => `${reference.repo ?? ""}#${reference.number}`;

/**
 * The union of the Regions of the rows a body closes, read through `region-paths.ts`, the parser the claim rules also use, never a second one. A row
 * whose body cannot be read is `unread` (refuse: absence is not proof the diff is inside), and one with no Region section at all is
 * `no-section` (nothing to compare against, said aloud).
 *
 * #2617: a row is read from the repository the body NAMES (`Closes owner/repo#N`) and from the default tracker when it names none, so
 * `rowBody` is called with the repository only for a qualified row -- a bare one is asked exactly as before. `row` in a `no-section` is the
 * row as written (`#7`, `owner/repo#7`).
 * #3083: a row that STATES its repository (`statedRepository`) and is opened in THAT repository's tree (`tree.repo`, the `--repo`) wrote its
 * bare paths relative to that root, so they are read as its key's; stated or opened elsewhere, a bare path is the first repository's as ever.
 * #1182: and so does a row QUALIFIED to that repository (`Closes owner/repo#N`) when its body states none.
 * @param references the rows the body closes
 * @param reads the reader of a row's body, the tree the rows are read in, and the project's code repositories
 * @param reads.rowBody reads a row's body from GitHub
 * @param reads.root the root files and folders of the tree the rows are read in (HEY-393)
 * @param reads.tree the repository this tree is, as its key and repository
 * @param reads.tree.key the key this tree's repository has in the project's declaration
 * @param reads.tree.repo the repository this tree is, as `owner/repo`
 * @param reads.code the project's code repositories
 * @returns the union of the Regions and the rows read, or why they could not be read
 */
export function readRegions(references: ClosesReference[], reads: RegionReads): RegionRead {
  const { rowBody, root, tree, code = homeProjectDeclaration().code } = reads;
  const union: Set<string> = new Set();
  const rows: RegionRow[] = [];
  for (const reference of references) {
    const failure = readRowInto(reference, { rowBody, root, tree, code }, { union, rows });
    if (failure !== null) return failure;
  }
  return { kind: "region", region: [...union], rows };
}

function readRowInto(reference: ClosesReference, dependencies: RowReads, { union, rows }: RegionAccumulator): RegionFailure | null {
  const read = readRowOf(reference, dependencies);
  if (read.kind !== "row") return read;
  for (const path of read.paths) union.add(path);
  rows.push(read.row);
  return null;
}

function readRowOf(reference: ClosesReference, { rowBody, root, tree, code }: RowReads): RowRead {
  const name = referenceName(reference);
  const read = rowBodyOrWhy(reference, rowBody);
  if ("why" in read) return { kind: "unread", why: `could not read row ${name}'s body (${read.why})` };
  const declared = declaredRegionFiles(read.text, root);
  if (declared === null) return { kind: "no-section", row: name };
  return { kind: "row", row: { reference, name, repositories: repositoryOfEntries({ declared, text: read.text, code }) },
    paths: regionPathsOf({ declared, text: read.text, reference, tree }) };
}

export function rowBodyOrWhy(reference: ClosesReference, rowBody: RowBodyReader): RowText {
  try {
    return { text: reference.repo === null ? rowBody(reference.number) : rowBody(reference.number, reference.repo) };
  } catch (error) {
    return { why: messageOf(error).split("\n", 1)[0] };
  }
}

function regionPathsOf({ declared, text, reference, tree }: RegionPathReads): string[] {
  const isKeyBare = tree.key !== "" && (statedRepository(text) ?? reference.repo) === tree.repo;
  return declared.map((path) => (isKeyBare && splitRegionEntry(path).key === "" ? `${tree.key}:${path}` : path));
}

function repositoryOfEntries({ declared, text, code }: RepositoryReads): string[] {
  const repositories = new Set<string>();
  for (const entry of declared) {
    const repository = repositoryOfEntry(entry, text, code);
    if (repository !== undefined) repositories.add(repository);
  }
  return [...repositories];
}

/**
 * agent-org#923: THE REPOSITORY A REGION ENTRY IS READ IN -- the one `regionRepository` and `readRegions` both ask. An entry whose key names one of the
 * project's code repositories is that repository's; a bare path is the row's stated repository, else the project's first. Undefined for a key the
 * project does not declare, which is no repository to read and so is skipped, not refused.
 * @param entry one Region entry, as `splitRegionEntry` reads it
 * @param text the row's body
 * @param code the project's code repositories
 */
export function repositoryOfEntry(entry: string, text: string, code: readonly CodeRepository[]): string | undefined {
  const { key } = splitRegionEntry(entry);
  return key === "" ? (statedRepository(text) ?? code[0]?.repo) : code.find((candidate) => candidate.key === key)?.repo;
}
