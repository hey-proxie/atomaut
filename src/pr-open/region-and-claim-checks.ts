/**
 * The Region check (#2417) and the claimed-row check (agent-org#744) that `pr-open` runs before a body is sent, reading each row's Region through the parser the claim rules use.
 */
import { closesReferences, extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import type { ClosesReference } from "../acceptance-commands/command-classes-and-declarations.ts";
import type { ClaimedBranchReport } from "../closes-mismatch-check.types.ts";
import { claimedBranchReport } from "../closes-mismatch-check-program.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { CodeRepository } from "../project/project-config.types.ts";
import { REPO } from "../project/project-identity.ts";
import { outsideRegionDeclarations, regionPassLine, regionRefusalText, standingAgainstRegion } from "../pulls/pr-open-region.ts";
import { readTreeRoot } from "../region-paths/tree-root.ts";
import { statedRepository } from "../row-file/issue-body-and-region-checks.ts";
import { declaredRegionFiles, splitRegionEntry } from "../specs/region-paths.ts";
import { EXIT_NOTHING_SENT } from "./exit-codes.ts";
import { defaultGit } from "./git-and-row-reads.ts";
import type { CommandRead } from "./index.types.ts";
import { flagAfter, messageOf } from "./invocation-arguments.ts";
import { referencesInReason } from "./reason-references.ts";
import type { BareClosesDependencies, BareClosesRefusal, ChangedFiles, ClaimedRowStepDependencies, ClosedRowsDependencies, DiffRegionDependencies, FlagHintReads, OpenPull, OtherHalfReads, OtherHalfRow, OtherRepositoryRead, OutsideFacts, RegionAccumulator, RegionDependencies, RegionFailure, RegionPathReads, RegionRead, RegionReads, RegionRow, RegionStepDependencies, RegionVerdict, ReportLines, RepositoryReads, RowBodyReader, RowRead, RowReads, RowText } from "./region-and-claim-checks.types.ts";

/**
 * #2617: a row as its body wrote it -- `#7`, or `owner/repo#7` when it named a repository.
 * @param reference the row the body closes, with its repository when it named one
 */
const referenceName = (reference: ClosesReference): string => `${reference.repo ?? ""}#${reference.number}`;

/** agent-org#923: a `Refs` line of a pull request body, which names a row without closing it. */
const REFS_LINE = /^\s*Refs\b.*$/gm;

/**
 * #2417: `checkRegion` in `main`'s terms: prints its note, or its refusal, and returns the exit code only for a refusal.
 * OFF when no `rowBody` is wired, which is every direct caller of `main` and none of the shipped CLI: the entry block
 * passes the real reader (#1352's `launchGate` is placed the same way, and `pr-open-region.test.ts` pins the wiring).
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies the seams the Region check reads
 * @param dependencies.git runs one git command
 * @param dependencies.rowBody reads a row's body from GitHub
 * @param dependencies.rootFiles the repository's root files, when a test injects them
 * @param dependencies.code the project's code repositories
 * @param dependencies.openPulls lists a repository's open pull requests
 * @param dependencies.out prints a note
 * @param dependencies.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function regionStep(body: string, rest: string[], { git, rowBody, rootFiles, code, openPulls, out, err }: RegionStepDependencies): number | null {
  if (!rowBody) return null;
  const region = checkRegion(body, rest, { git, rowBody, rootFiles, code, openPulls });
  if (region.refusal) {
    err(`${region.refusal}\n`);
    return EXIT_NOTHING_SENT;
  }
  if (region.note) out(`${region.note}\n`);
  return null;
}

/**
 * The one refusal of {@link checkRegion} that reads no diff, a bare `Closes #N` in another repository (#2995), printed and returned as the exit code. A merged or closed pull request is still asked it (HEY-543).
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies the readers the repository's name asks, and the refusal printer
 * @param dependencies.git runs one git command
 * @param dependencies.code the project's code repositories
 * @param dependencies.err prints a refusal
 */
export function bareClosesStep(body: string, rest: string[], { git = defaultGit, code, err }: RegionStepDependencies): number | null {
  const closes = extractClosesDeclaration(body);
  if (closes.kind !== "closes") return null;
  const bare = bareClosesRefusal({ rest, references: closesReferences(closes), git, code });
  if (bare === null) return null;
  err(`${bare.refusal}\n`);
  return EXIT_NOTHING_SENT;
}

/**
 * THE REGION CHECK (#2417), pure over its seams: the row's body (`rowBody`, GitHub) and the diff (`git`, the local tree,
 * which #1344/#1446 already require to be the head being sent). `refusal` is the whole text to refuse with, `note` the
 * one line to print when nothing is refused. Both are null only when there is nothing to say: a body whose `Closes` is
 * missing or malformed, which `checkBody` refuses next in its own words.
 *
 * DECISIONS THE ROW MADE AND THE PR STATES: the row is the one `Closes #N` names (several: the union of their
 * Regions); `Closes: none` has no row and so no Region, and says so; a row that cannot be read REFUSES, because the
 * alternative is a check that passes exactly when GitHub is down.
 * A path outside the Region passes only by a declared `Outside-Region:` line, never by an override.
 * The other half of a row that spans repositories is asked before the diff, and its refusal is about the row, not the diff.
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies `code` is the project's code
 *   repositories, for which one THIS tree is (`--repo`); `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 * @param dependencies.git runs one git command
 * @param dependencies.rowBody reads a row's body from GitHub
 * @param dependencies.rootFiles the repository's root files, when a test injects them
 * @param dependencies.code `code` is the project's code repositories, for which one THIS tree is (`--repo`)
 * @param dependencies.openPulls `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 */
export function checkRegion(body: string, rest: string[], { git = defaultGit, rowBody, rootFiles, code, openPulls }: RegionDependencies): RegionVerdict {
  const closes = extractClosesDeclaration(body);
  if (closes.kind === "none") {
    return { refusal: null, note: "REGION: not checked -- `Closes: none` names no row, so there is no Region to read." };
  }
  if (closes.kind !== "closes") return { refusal: null, note: null };
  const references = closesReferences(closes);
  const bare = bareClosesRefusal({ rest, references, git, code });
  if (bare !== null) return bare;
  return checkClosedRows(body, rest, { references, git, rowBody, rootFiles, code, openPulls });
}

function checkClosedRows(body: string, rest: string[], dependencies: ClosedRowsDependencies): RegionVerdict {
  const prRepository = flagAfter(rest, "--repo") ?? REPO;
  const rows = dependencies.references.map(referenceName).join(", ");
  const treeKey = treeKeyOf(rest, dependencies.code);
  const root = readTreeRoot(dependencies.git, ["HEAD", `origin/${flagAfter(rest, "--base") ?? "main"}`], dependencies.rootFiles);
  const read = readRegions(dependencies.references, { rowBody: dependencies.rowBody, root, tree: { key: treeKey, repo: prRepository }, code: dependencies.code ?? homeProjectDeclaration().code });
  if (read.kind !== "region") return unreadRegionVerdict(read, rows);
  const otherHalf = dependencies.openPulls ? otherHalfRefusal(read.rows, { prRepo: prRepository, openPulls: dependencies.openPulls }) : null;
  if (otherHalf !== null) return { refusal: otherHalf, note: null };
  return regionVerdictOf(body, rest, { git: dependencies.git, code: dependencies.code, region: read.region, rows, prRepo: prRepository, treeKey });
}

function unreadRegionVerdict(read: RegionFailure, rows: string): RegionVerdict {
  if (read.kind === "no-section") return { refusal: null, note: `REGION: not checked -- row ${read.row} has no Region section to read.` };
  return { refusal: `pr-open: REFUSED -- ${read.why}, so the diff cannot be checked against ${rows}'s Region. `
    + "Retry once GitHub answers. Nothing was sent to GitHub (#2417).", note: null };
}

function regionVerdictOf(body: string, rest: string[], dependencies: DiffRegionDependencies): RegionVerdict {
  const base = `origin/${flagAfter(rest, "--base") ?? "main"}`;
  const diff = changedFilesOrWhy(dependencies.git, base);
  if ("why" in diff) return { refusal: `pr-open: REFUSED -- could not read the diff ${base}...HEAD (${diff.why}), `
    + `so ${dependencies.rows}'s Region cannot be checked. Nothing was sent to GitHub (#2417).`, note: null };
  const { declared, malformed } = outsideRegionDeclarations(body);
  const standing = diff.files.map((file) => standingAgainstRegion(file, { region: dependencies.region, declared, treeKey: dependencies.treeKey }));
  const outside = diff.files.filter((_file, index) => standing[index] === "outside");
  if (outside.length > 0) return outsideVerdict(rest, dependencies, { base, outside, malformed });
  return { refusal: null, note: regionPassLine({ rows: dependencies.rows, changed: diff.files, standing, base }) };
}

function outsideVerdict(rest: string[], dependencies: DiffRegionDependencies, { base, outside, malformed }: OutsideFacts): RegionVerdict {
  const hint = repositoryFlagHint(rest, dependencies.prRepo, { git: dependencies.git, code: dependencies.code });
  return { refusal: regionRefusalText({ rows: dependencies.rows, outside, region: dependencies.region, base, malformed }) + hint, note: null };
}

function changedFilesOrWhy(git: CommandRead, base: string): ChangedFiles {
  try {
    return { files: git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]).split("\0").filter(Boolean) };
  } catch (error) {
    return { why: messageOf(error).split("\n", 1)[0] };
  }
}

/**
 * #2995: a bare `Closes #N` in another repository's PR names THAT repository's issue, and is refused. #4469: which
 * repository that is falls back to the checkout's `origin` when `--repo` is absent, FOR THIS TEST ONLY -- `checkRegion`'s
 * `prRepo` still picks the tree, as it did (#3149 keeps it a thing the caller says). Null when the rows name no bare
 * reference, or name one of this repository's.
 * @param dependencies the caller's arguments, the rows the body closes, and the readers the repository's name asks
 */
function bareClosesRefusal(dependencies: BareClosesDependencies): BareClosesRefusal {
  const bareRepository = flagAfter(dependencies.rest, "--repo") ?? originRepositoryOf(dependencies.git, dependencies.code ?? homeProjectDeclaration().code) ?? REPO;
  const bare = bareRepository === REPO ? undefined : dependencies.references.find((reference) => reference.repo === null);
  if (bare) return { refusal: `pr-open: REFUSED -- \`Closes #${bare.number}\` names an issue of ${bareRepository}, not a row of ${REPO}. Write \`Closes ${REPO}#${bare.number}\`. Nothing was sent (#2995).`, note: null };
  return null;
}

/**
 * agent-org#923: A `Closes` OF A ROW WHOSE REGION SPANS SEVERAL REPOSITORIES IS REFUSED while another repository's open pull request names that row,
 * because that half is still open: a11ign#4969 closed its row with the second half unmerged. Only `create` asks, and the refusal says what to write
 * instead (`Closes: none -- first half of <row>`). A repository whose open pull requests cannot be listed REFUSES too, as an unread row does: an
 * empty answer after a failed read would pass exactly when GitHub is down. Every repository of the Region but this tree's is asked.
 * The key a refusal names is qualified, because a bare `#N` in another repository's pull request reads as that repository's row.
 * @param rows the rows the body closes, each with its Region
 * @param dependencies the pull request's repository and the open-pull reader
 * @param dependencies.prRepo the repository this pull request opens in
 * @param dependencies.openPulls lists a repository's open pull requests, or null when it cannot
 * @returns the refusal, or null when no other half is open
 */
function otherHalfRefusal(rows: RegionRow[], { prRepo, openPulls }: OtherHalfReads): string | null {
  for (const row of rows) {
    const refusal = otherHalfOfSpanningRow(row, { prRepo, openPulls });
    if (refusal !== null) return refusal;
  }
  return null;
}

function otherHalfOfSpanningRow(row: RegionRow, { prRepo, openPulls }: OtherHalfReads): string | null {
  if (row.repositories.length < 2) return null;
  const key = `${row.reference.repo ?? REPO}#${row.reference.number}`;
  return otherHalfOfRow({ row, key, prRepo, openPulls });
}

function otherHalfOfRow({ row, key, prRepo, openPulls }: OtherHalfRow): string | null {
  const spans = row.repositories.join(" and ");
  for (const repository of row.repositories) {
    const refusal = repository === prRepo ? null : refusalOfOtherRepository({ row, repo: repository, spans, key, openPulls });
    if (refusal !== null) return refusal;
  }
  return null;
}

function refusalOfOtherRepository({ row, repo, spans, key, openPulls }: OtherRepositoryRead): string | null {
  const pulls = openPulls(repo);
  if (pulls === null) {
    return `pr-open: REFUSED -- ${row.name}'s Region spans ${spans}, and the open pull requests of ${repo} could not be read, so whether that half is still open cannot be said. `
      + "Retry once GitHub answers. Nothing was sent to GitHub (agent-org#923).";
  }
  const holder = pulls.find((pull) => isNamingRow(pull, key, repo));
  if (holder === undefined) return null;
  return `pr-open: REFUSED -- ${row.name}'s Region spans ${spans}, and ${repo}#${holder.number} is open and names ${key}, so a \`Closes\` of ${key} here `
    + `would close the row while that half is still open. Write \`Closes: none -- first half of ${key}\` in this pull request instead, and close the row `
    + "from the pull request that finishes its last half. Nothing was sent to GitHub (agent-org#923).";
}

/**
 * agent-org#923: whether an open pull request NAMES the row `rowKey` (`owner/repo#N`): its `Closes` list, a `Closes: none` reason, or a `Refs` line. A
 * bare number is the pull request's own repository's, as GitHub reads it (`pullRepository`), so it names the row only from the row's repository.
 * @param pull the open pull request
 * @param rowKey the row as `owner/repo#N`
 * @param pullRepository the repository the pull request is open in
 */
function isNamingRow(pull: OpenPull, rowKey: string, pullRepository: string): boolean {
  const declaration = extractClosesDeclaration(pull.body);
  const closed = declaration.kind === "closes" ? closesReferences(declaration) : (declaration.kind === "none" ? referencesInReason(declaration.reason) : []);
  const referenced = pull.body.matchAll(REFS_LINE).flatMap(([line]) => referencesInReason(line)).toArray();
  return [...closed, ...referenced].some((reference) => `${reference.repo ?? pullRepository}#${reference.number}`.toLowerCase() === rowKey.toLowerCase());
}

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
function readRegions(references: ClosesReference[], reads: RegionReads): RegionRead {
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

/**
 * #2617: WHICH DECLARED REPOSITORY THIS TREE IS, by `--repo` (the flag `gh pr` takes to name one), as its key -- the first repository's,
 * the empty key, when the flag is absent or names none the declaration lists. It is what makes a Region entry's prefix mean a tree.
 * @param rest the args handed to `gh pr <mode>`
 * @param [code] the project's code repositories; absent, the declaration's
 */
function treeKeyOf(rest: string[], code: readonly CodeRepository[] = homeProjectDeclaration().code): string {
  const repository = flagAfter(rest, "--repo");
  return code.find((entry) => entry.repo === repository)?.key ?? "";
}

/**
 * #3149/#4469: THE DECLARED REPOSITORY THIS CHECKOUT'S `origin` IS, or undefined when `origin` cannot be read or is no repository the project
 * declares. Shared by the `--repo` hint and by the bare `Closes #N` test, which must not fall back to the tracker for a PR opened from
 * another repository's checkout (lab#39: `Closes: #4305, #4372` accepted, #4372 shelved by B4 for 71 ticks).
 * An origin that cannot be read is no repository, and callers lose only a hint or a refusal they could not have made.
 * @param git runs one git command
 * @param code the project's code repositories
 */
export function originRepositoryOf(git: CommandRead, code: readonly CodeRepository[]): string | undefined {
  const remote = remoteSlugOf(git);
  return code.some((entry) => entry.repo === remote) ? remote : undefined;
}

/**
 * The `owner/name` of the GitHub repository `origin` is, or undefined when it cannot be read or is none. The host is read in any case, with a port
 * before the path (`ssh.github.com:443/`), and the address may end in `.git`, a slash, or both.
 * @param git runs one git command
 */
export function remoteSlugOf(git: CommandRead): string | undefined {
  try {
    return /github\.com(?::\d+\/|[:/])([^/\s]+\/[^/\s]+?)(?:\.git)?\/?\s*$/i.exec(git(["remote", "get-url", "origin"]))?.[1];
  } catch (error) {
    void error;
    return undefined;
  }
}

/**
 * #3149: WHICH DECLARED REPOSITORY THIS CHECKOUT IS, said when `--repo` was not passed -- or "" when nothing needs saying. `treeKeyOf` reads
 * the flag only, so a session in another repository's worktree who left it off had that tree read as the first repository's and was refused
 * its own paths, in words that never named the flag; and followed the refusal's remedy (`Outside-Region:`) into false statements. The hint
 * is a line on the refusal, not an inference: `gh pr` picks its repository from the same remote, but WHICH TREE the Region is read against
 * stays a thing the caller says.
 * @param rest the args handed to `gh pr <mode>`
 * @param prRepository the repository the PR is read as opened in
 * @param dependencies the checkout's git reader and the project's code repositories
 * @param dependencies.git runs one git command
 * @param dependencies.code the project's code repositories
 */
function repositoryFlagHint(rest: string[], prRepository: string, { git, code = homeProjectDeclaration().code }: FlagHintReads): string {
  if (flagAfter(rest, "--repo") !== null) return "";
  const remote = originRepositoryOf(git, code);
  if (remote === undefined || remote === prRepository) return "";
  return `\nThis checkout's origin is ${remote}, a repository of the project, and \`--repo\` was not passed, so these paths were read as ${prRepository}'s tree. `
    + `If the PR is for ${remote}, pass \`--repo ${remote}\` BEFORE writing any Outside-Region line (#3149).`;
}

/**
 * agent-org#744: A PULL REQUEST ON A CLAIMED ROW'S BRANCH CANNOT DECLARE `Closes: none`, AND THE AUTHOR IS TOLD HERE. `closes-mismatch-check.ts`
 * refuses it in CI, after the pull request exists and after the worker has moved on; three rows (agent-org#475 and #560, a11ign#4874) stayed
 * open with a worker holding the claim because the refusal was never reached for a pull request in another tracker. This is the same
 * comparison (`claimedBranchReport`, the head ref against every declared tracker's `Claimed-branch:` records), run before anything is sent.
 *
 * ONLY A MATCH REFUSES. A tracker that cannot be read is printed as `UNCHECKED` and goes on: CI asks again, and a GitHub blip must not stop
 * a pull request that finishes no row. A body that is not `Closes: none` is not asked (no read is made for it), and so is a pull request on
 * a branch no claim names, which passes with `Closes: none -- <reason>` as before. OFF when no `claimedRows` is wired, which is every direct
 * caller of `main` and none of the shipped CLI (the entry block wires it, as `regionStep`'s `rowBody` is).
 * An unreadable branch is reported as unchecked by the comparison, not refused.
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param dependencies the checkout's git reader, the project's code repositories, the claimed rows reader, and the output seams
 * @param dependencies.git runs one git command
 * @param dependencies.code the project's code repositories
 * @param dependencies.claimedRows lists the rows claimed on a branch, per repository
 * @param dependencies.out prints a note
 * @param dependencies.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function claimedRowStep(body: string, rest: string[], { git = defaultGit, code, claimedRows, out, err }: ClaimedRowStepDependencies): number | null {
  if (!claimedRows) return null;
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind !== "none") return null;
  const branch = branchOfHead(rest, git);
  const head = branch ? { branch, fork: false } : null;
  const prRepository = flagAfter(rest, "--repo") ?? originRepositoryOf(git, code ?? homeProjectDeclaration().code) ?? REPO;
  return claimedReportStep(claimedBranchReport(declaration, head, { rows: claimedRows(prRepository), prRepo: prRepository }), { out, err });
}

function branchOfHead(rest: string[], git: CommandRead): string | null {
  let branch = flagAfter(rest, "--head");
  if (branch === null) {
    try {
      branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    } catch (error) {
      void error;
    }
  }
  return branch;
}

function claimedReportStep(report: ClaimedBranchReport, { out, err }: ReportLines): number | null {
  if (report.ok === null) {
    out(`pr-open: UNCHECKED -- the claimed-row comparison for \`Closes: none\` was skipped: ${report.reason}. CI asks again.\n`);
    return null;
  }
  if (report.ok) return null;
  err(`pr-open: REFUSED -- a claimed row's own pull request cannot declare \`Closes: none\`, because the merge is what closes the row:\n`
    + `${report.reasons.map((reason) => `  ${reason}`).join("\n")}\nNothing was sent (agent-org#744).\n`);
  return EXIT_NOTHING_SENT;
}
