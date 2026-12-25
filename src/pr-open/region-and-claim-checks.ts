/**
 * The Region check (#2417) and the claimed-row check (agent-org#744) that `pr-open` runs before a body is sent, reading each row's Region through the parser the claim rules use.
 */
import { EXIT_NOTHING_SENT } from "./exit-codes.ts";
import { messageOf, flagAfter } from "./invocation-args.ts";
import { defaultGit } from "./git-and-row-reads.ts";
import { closesReferences, extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { readTreeRoot, type TreeRoot } from "../region-paths/tree-root.ts";
import { declaredRegionFiles, splitRegionEntry } from "../specs/region-paths.ts";
import { outsideRegionDeclarations, regionPassLine, regionRefusalText, standingAgainstRegion } from "../pulls/pr-open-region.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { statedRepository } from "../row-file/issue-body-and-region-checks.ts";
import { REPO } from "../project/project-identity.ts";
import { referencesInReason } from "../failures/merged-row-open-incident.ts";
import type { ClosesReference } from "../acceptance-commands/command-classes-and-declarations.ts";
import { claimedBranchReport, type ClaimedRow, type ClaimedRows } from "../closes-mismatch-check.ts";
import type { ClaimedBranchReport } from "../closes-mismatch-check.types.ts";

/** agent-org#923: one row the body closes, as its Region reads: the repositories its entries are read in, in no order. */
type RegionRow = { reference: import("../acceptance-commands/command-classes-and-declarations.ts").ClosesReference; name: string; repositories: string[]; };
type RegionVerdict = { refusal: string | null; note: string | null; };

type RegionRead = { kind: "region"; region: string[]; rows: RegionRow[]; } | { kind: "unread"; why: string; } | { kind: "no-section"; row: string; };

type RowRead = { kind: "row"; row: RegionRow; paths: string[]; } | { kind: "unread"; why: string; } | { kind: "no-section"; row: string; };

type RegionDeps = {
  git?: (args: string[]) => string; rowBody: (number: number, repo?: string) => string; rootFiles?: Set<string>;
  code?: readonly { key: string; repo: string; }[]; openPulls?: (repo: string) => OpenPull[] | null;
};

type RegionStepDeps = {
  git?: (args: string[]) => string; rowBody?: (number: number, repo?: string) => string; rootFiles?: Set<string>;
  code?: readonly { key: string; repo: string; }[]; openPulls?: (repo: string) => OpenPull[] | null; out: (line: string) => void; err: (line: string) => void;
};

type ClosedRowsDeps = {
  references: ClosesReference[]; git: (args: string[]) => string; rowBody: (number: number, repo?: string) => string; rootFiles?: Set<string>;
  code?: readonly { key: string; repo: string; }[]; openPulls?: (repo: string) => OpenPull[] | null;
};

type DiffRegionDeps = {
  git: (args: string[]) => string; code?: readonly { key: string; repo: string; }[]; region: string[]; rows: string; prRepo: string; treeKey: string;
};

/**
 * #2617: a row as its body wrote it -- `#7`, or `owner/repo#7` when it named a repository.
 * @param reference the row the body closes, with its repository when it named one
 */
const referenceName = (reference: import("../acceptance-commands/command-classes-and-declarations.ts").ClosesReference): string => `${reference.repo ?? ""}#${reference.number}`;

/** agent-org#923: an open pull request, as the other half of a row reads it: its number and its body. */
export type OpenPull = { number: number; body: string; };

/** agent-org#923: a `Refs` line of a pull request body, which names a row without closing it. */
const REFS_LINE = /^\s*Refs\b.*$/gm;

/**
 * #2417: `checkRegion` in `main`'s terms: prints its note, or its refusal, and returns the exit code only for a refusal.
 * OFF when no `rowBody` is wired, which is every direct caller of `main` and none of the shipped CLI: the entry block
 * passes the real reader (#1352's `launchGate` is placed the same way, and `pr-open-region.test.ts` pins the wiring).
 * @param body the pull request body
 * @param rest the args handed to `gh pr <mode>`
 * @param deps the seams the Region check reads
 * @param deps.git runs one git command
 * @param deps.rowBody reads a row's body from GitHub
 * @param deps.rootFiles the repository's root files, when a test injects them
 * @param deps.code the project's code repositories
 * @param deps.openPulls lists a repository's open pull requests
 * @param deps.out prints a note
 * @param deps.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function regionStep(body: string, rest: string[], { git, rowBody, rootFiles, code, openPulls, out, err }: RegionStepDeps): number | null {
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
 * @param deps `code` is the project's code
 *   repositories, for which one THIS tree is (`--repo`); `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 * @param deps.git runs one git command
 * @param deps.rowBody reads a row's body from GitHub
 * @param deps.rootFiles the repository's root files, when a test injects them
 * @param deps.code `code` is the project's code repositories, for which one THIS tree is (`--repo`)
 * @param deps.openPulls `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 */
export function checkRegion(body: string, rest: string[], { git = defaultGit, rowBody, rootFiles, code, openPulls }: RegionDeps): RegionVerdict {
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

function checkClosedRows(body: string, rest: string[], deps: ClosedRowsDeps): RegionVerdict {
  const prRepo = flagAfter(rest, "--repo") ?? REPO;
  const rows = deps.references.map(referenceName).join(", ");
  const treeKey = treeKeyOf(rest, deps.code);
  const root = readTreeRoot(deps.git, ["HEAD", `origin/${flagAfter(rest, "--base") ?? "main"}`], deps.rootFiles);
  const read = readRegions(deps.references, { rowBody: deps.rowBody, root, tree: { key: treeKey, repo: prRepo }, code: deps.code ?? homeProjectDeclaration().code });
  if (read.kind !== "region") return unreadRegionVerdict(read, rows);
  const otherHalf = deps.openPulls ? otherHalfRefusal(read.rows, { prRepo, openPulls: deps.openPulls }) : null;
  if (otherHalf !== null) return { refusal: otherHalf, note: null };
  return regionVerdictOf(body, rest, { git: deps.git, code: deps.code, region: read.region, rows, prRepo, treeKey });
}

function unreadRegionVerdict(read: Exclude<RegionRead, { kind: "region"; }>, rows: string): RegionVerdict {
  if (read.kind === "no-section") return { refusal: null, note: `REGION: not checked -- row ${read.row} has no Region section to read.` };
  return { refusal: `pr-open: REFUSED -- ${read.why}, so the diff cannot be checked against ${rows}'s Region. `
    + "Retry once GitHub answers. Nothing was sent to GitHub (#2417).", note: null };
}

function regionVerdictOf(body: string, rest: string[], deps: DiffRegionDeps): RegionVerdict {
  const base = `origin/${flagAfter(rest, "--base") ?? "main"}`;
  const diff = changedFilesOrWhy(deps.git, base);
  if ("why" in diff) return { refusal: `pr-open: REFUSED -- could not read the diff ${base}...HEAD (${diff.why}), `
    + `so ${deps.rows}'s Region cannot be checked. Nothing was sent to GitHub (#2417).`, note: null };
  const { declared, malformed } = outsideRegionDeclarations(body);
  const standing = diff.files.map((file) => standingAgainstRegion(file, { region: deps.region, declared, treeKey: deps.treeKey }));
  const outside = diff.files.filter((_file, index) => standing[index] === "outside");
  if (outside.length > 0) return outsideVerdict(rest, deps, { base, outside, malformed });
  return { refusal: null, note: regionPassLine({ rows: deps.rows, changed: diff.files, standing, base }) };
}

function outsideVerdict(rest: string[], deps: DiffRegionDeps, { base, outside, malformed }: { base: string; outside: string[]; malformed: string[]; }): RegionVerdict {
  const hint = repoFlagHint(rest, deps.prRepo, { git: deps.git, code: deps.code });
  return { refusal: regionRefusalText({ rows: deps.rows, outside, region: deps.region, base, malformed }) + hint, note: null };
}

function changedFilesOrWhy(git: (args: string[]) => string, base: string): { files: string[]; } | { why: string; } {
  try {
    return { files: git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]).split("\0").filter(Boolean) };
  } catch (error) {
    return { why: messageOf(error).split("\n")[0] };
  }
}

/** The bare-Closes check's seams: the caller's arguments, the rows the body closes, and the readers the repository's name asks. */
type BareClosesDeps = {
  rest: string[]; references: import("../acceptance-commands/command-classes-and-declarations.ts").ClosesReference[];
  git: (args: string[]) => string; code?: readonly { key: string; repo: string; }[];
};

/**
 * #2995: a bare `Closes #N` in another repository's PR names THAT repository's issue, and is refused. #4469: which
 * repository that is falls back to the checkout's `origin` when `--repo` is absent, FOR THIS TEST ONLY -- `checkRegion`'s
 * `prRepo` still picks the tree, as it did (#3149 keeps it a thing the caller says). Null when the rows name no bare
 * reference, or name one of this repository's.
 * @param deps the caller's arguments, the rows the body closes, and the readers the repository's name asks
 */
function bareClosesRefusal(deps: BareClosesDeps): { refusal: string; note: null; } | null {
  const bareRepo = flagAfter(deps.rest, "--repo") ?? originRepositoryOf(deps.git, deps.code ?? homeProjectDeclaration().code) ?? REPO;
  const bare = bareRepo === REPO ? undefined : deps.references.find((reference) => reference.repo === null);
  if (bare) return { refusal: `pr-open: REFUSED -- \`Closes #${bare.number}\` names an issue of ${bareRepo}, not a row of ${REPO}. Write \`Closes ${REPO}#${bare.number}\`. Nothing was sent (#2995).`, note: null };
  return null;
}

/**
 * agent-org#923: A `Closes` OF A ROW WHOSE REGION SPANS SEVERAL REPOSITORIES IS REFUSED while another repository's open pull request names that row,
 * because that half is still open: a11ign#4969 closed its row with the second half unmerged. Only `create` asks, and the refusal says what to write
 * instead (`Closes: none -- first half of <row>`). A repository whose open pull requests cannot be listed REFUSES too, as an unread row does: an
 * empty answer after a failed read would pass exactly when GitHub is down. Every repository of the Region but this tree's is asked.
 * The key a refusal names is qualified, because a bare `#N` in another repository's pull request reads as that repository's row.
 * @param rows the rows the body closes, each with its Region
 * @param deps the pull request's repository and the open-pull reader
 * @param deps.prRepo the repository this pull request opens in
 * @param deps.openPulls lists a repository's open pull requests, or null when it cannot
 * @returns the refusal, or null when no other half is open
 */
function otherHalfRefusal(rows: RegionRow[], { prRepo, openPulls }: { prRepo: string; openPulls: (repo: string) => OpenPull[] | null; }): string | null {
  for (const row of rows) {
    const refusal = otherHalfOfSpanningRow(row, { prRepo, openPulls });
    if (refusal !== null) return refusal;
  }
  return null;
}

function otherHalfOfSpanningRow(row: RegionRow, { prRepo, openPulls }: { prRepo: string; openPulls: (repo: string) => OpenPull[] | null; }): string | null {
  if (row.repositories.length < 2) return null;
  const key = `${row.reference.repo ?? REPO}#${row.reference.number}`;
  return otherHalfOfRow({ row, key, prRepo, openPulls });
}

function otherHalfOfRow({ row, key, prRepo, openPulls }: { row: RegionRow; key: string; prRepo: string; openPulls: (repo: string) => OpenPull[] | null; }): string | null {
  const spans = row.repositories.join(" and ");
  for (const repo of row.repositories) {
    const refusal = repo === prRepo ? null : refusalOfOtherRepo({ row, repo, spans, key, openPulls });
    if (refusal !== null) return refusal;
  }
  return null;
}

function refusalOfOtherRepo({ row, repo, spans, key, openPulls }: { row: RegionRow; repo: string; spans: string; key: string; openPulls: (repo: string) => OpenPull[] | null; }): string | null {
  const pulls = openPulls(repo);
  if (pulls === null) {
    return `pr-open: REFUSED -- ${row.name}'s Region spans ${spans}, and the open pull requests of ${repo} could not be read, so whether that half is still open cannot be said. `
      + "Retry once GitHub answers. Nothing was sent to GitHub (agent-org#923).";
  }
  const holder = pulls.find((pull) => namesRow(pull, key, repo));
  if (holder === undefined) return null;
  return `pr-open: REFUSED -- ${row.name}'s Region spans ${spans}, and ${repo}#${holder.number} is open and names ${key}, so a \`Closes\` of ${key} here `
    + `would close the row while that half is still open. Write \`Closes: none -- first half of ${key}\` in this pull request instead, and close the row `
    + "from the pull request that finishes its last half. Nothing was sent to GitHub (agent-org#923).";
}

/**
 * agent-org#923: whether an open pull request NAMES the row `rowKey` (`owner/repo#N`): its `Closes` list, a `Closes: none` reason, or a `Refs` line. A
 * bare number is the pull request's own repository's, as GitHub reads it (`pullRepo`), so it names the row only from the row's repository.
 * @param pull the open pull request
 * @param rowKey the row as `owner/repo#N`
 * @param pullRepo the repository the pull request is open in
 */
function namesRow(pull: OpenPull, rowKey: string, pullRepo: string): boolean {
  const declaration = extractClosesDeclaration(pull.body);
  const closed = declaration.kind === "closes" ? closesReferences(declaration) : declaration.kind === "none" ? referencesInReason(declaration.reason) : [];
  const referenced = [...pull.body.matchAll(REFS_LINE)].flatMap(([line]) => referencesInReason(line));
  return [...closed, ...referenced].some((reference) => `${reference.repo ?? pullRepo}#${reference.number}`.toLowerCase() === rowKey.toLowerCase());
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
 * @param deps the reader of a row's body, the tree the rows are read in, and the project's code repositories
 * @param deps.rowBody reads a row's body from GitHub
 * @param deps.root the root files and folders of the tree the rows are read in (HEY-393)
 * @param deps.tree the repository this tree is, as its key and repository
 * @param deps.tree.key the key this tree's repository has in the project's declaration
 * @param deps.tree.repo the repository this tree is, as `owner/repo`
 * @param deps.code the project's code repositories
 * @returns the union of the Regions and the rows read, or why they could not be read
 */
function readRegions(references: ClosesReference[], { rowBody, root, tree, code = homeProjectDeclaration().code }: { rowBody: (number: number, repo?: string) => string; root: Partial<TreeRoot>; tree: { key: string; repo: string | undefined; }; code?: readonly { key: string; repo: string; }[]; }): RegionRead {
  const union: Set<string> = new Set();
  const rows: RegionRow[] = [];
  for (const reference of references) {
    const failure = readRowInto(reference, { rowBody, root, tree, code }, { union, rows });
    if (failure !== null) return failure;
  }
  return { kind: "region", region: [...union], rows };
}

function readRowInto(reference: ClosesReference, deps: { rowBody: (number: number, repo?: string) => string; root: Partial<TreeRoot>; tree: { key: string; repo: string | undefined; }; code: readonly { key: string; repo: string; }[]; }, { union, rows }: { union: Set<string>; rows: RegionRow[]; }): Exclude<RegionRead, { kind: "region"; }> | null {
  const read = readRowOf(reference, deps);
  if (read.kind !== "row") return read;
  for (const path of read.paths) union.add(path);
  rows.push(read.row);
  return null;
}

function readRowOf(reference: ClosesReference, { rowBody, root, tree, code }: { rowBody: (number: number, repo?: string) => string; root: Partial<TreeRoot>; tree: { key: string; repo: string | undefined; }; code: readonly { key: string; repo: string; }[]; }): RowRead {
  const name = referenceName(reference);
  const read = rowBodyOrWhy(reference, rowBody);
  if ("why" in read) return { kind: "unread", why: `could not read row ${name}'s body (${read.why})` };
  const declared = declaredRegionFiles(read.text, root);
  if (declared === null) return { kind: "no-section", row: name };
  return { kind: "row", row: { reference, name, repositories: repositoryOfEntries({ declared, text: read.text, code }) },
    paths: regionPathsOf({ declared, text: read.text, reference, tree }) };
}

export function rowBodyOrWhy(reference: ClosesReference, rowBody: (number: number, repo?: string) => string): { text: string; } | { why: string; } {
  try {
    return { text: reference.repo === null ? rowBody(reference.number) : rowBody(reference.number, reference.repo) };
  } catch (error) {
    return { why: messageOf(error).split("\n")[0] };
  }
}

function regionPathsOf({ declared, text, reference, tree }: { declared: string[]; text: string; reference: ClosesReference; tree: { key: string; repo: string | undefined; }; }): string[] {
  const keyBare = tree.key !== "" && (statedRepository(text) ?? reference.repo) === tree.repo;
  return declared.map((path) => (keyBare && splitRegionEntry(path).key === "" ? `${tree.key}:${path}` : path));
}

function repositoryOfEntries({ declared, text, code }: { declared: string[]; text: string; code: readonly { key: string; repo: string; }[]; }): string[] {
  const repositories = new Set<string>();
  for (const entry of declared) {
    const repo = repositoryOfEntry(entry, text, code);
    if (repo !== undefined) repositories.add(repo);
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
export function repositoryOfEntry(entry: string, text: string, code: readonly { key: string; repo: string; }[]): string | undefined {
  const { key } = splitRegionEntry(entry);
  return key === "" ? (statedRepository(text) ?? code[0]?.repo) : code.find((candidate) => candidate.key === key)?.repo;
}

/**
 * #2617: WHICH DECLARED REPOSITORY THIS TREE IS, by `--repo` (the flag `gh pr` takes to name one), as its key -- the first repository's,
 * the empty key, when the flag is absent or names none the declaration lists. It is what makes a Region entry's prefix mean a tree.
 * @param rest the args handed to `gh pr <mode>`
 * @param [code] the project's code repositories; absent, the declaration's
 */
function treeKeyOf(rest: string[], code: readonly { key: string; repo: string; }[] = homeProjectDeclaration().code): string {
  const repo = flagAfter(rest, "--repo");
  return code.find((entry) => entry.repo === repo)?.key ?? "";
}

/**
 * #3149/#4469: THE DECLARED REPOSITORY THIS CHECKOUT'S `origin` IS, or undefined when `origin` cannot be read or is no repository the project
 * declares. Shared by the `--repo` hint and by the bare `Closes #N` test, which must not fall back to the tracker for a PR opened from
 * another repository's checkout (lab#39: `Closes: #4305, #4372` accepted, #4372 shelved by B4 for 71 ticks).
 * An origin that cannot be read is no repository, and callers lose only a hint or a refusal they could not have made.
 * @param git runs one git command
 * @param code the project's code repositories
 */
export function originRepositoryOf(git: (args: string[]) => string, code: readonly { key: string; repo: string; }[]): string | undefined {
  const remote = remoteSlugOf(git);
  return code.some((entry) => entry.repo === remote) ? remote : undefined;
}

export function remoteSlugOf(git: (args: string[]) => string): string | undefined {
  try {
    return /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/.exec(git(["remote", "get-url", "origin"]))?.[1];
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
 * @param prRepo the repository the PR is read as opened in
 * @param deps the checkout's git reader and the project's code repositories
 * @param deps.git runs one git command
 * @param deps.code the project's code repositories
 */
function repoFlagHint(rest: string[], prRepo: string, { git, code = homeProjectDeclaration().code }: { git: (args: string[]) => string; code?: readonly { key: string; repo: string; }[]; }): string {
  if (flagAfter(rest, "--repo") !== null) return "";
  const remote = originRepositoryOf(git, code);
  if (remote === undefined || remote === prRepo) return "";
  return `\nThis checkout's origin is ${remote}, a repository of the project, and \`--repo\` was not passed, so these paths were read as ${prRepo}'s tree. `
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
 * @param deps the checkout's git reader, the project's code repositories, the claimed rows reader, and the output seams
 * @param deps.git runs one git command
 * @param deps.code the project's code repositories
 * @param deps.claimedRows lists the rows claimed on a branch, per repository
 * @param deps.out prints a note
 * @param deps.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function claimedRowStep(body: string, rest: string[], { git = defaultGit, code, claimedRows, out, err }: {
        git?: (args: string[]) => string; code?: readonly { key: string; repo: string; }[];
        claimedRows?: (prRepo: string) => ClaimedRow[] | ClaimedRows | null; out: (line: string) => void; err: (line: string) => void;
    }): number | null {
  if (!claimedRows) return null;
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind !== "none") return null;
  const branch = branchOfHead(rest, git);
  const head = branch ? { branch, fork: false } : null;
  const prRepo = flagAfter(rest, "--repo") ?? originRepositoryOf(git, code ?? homeProjectDeclaration().code) ?? REPO;
  return claimedReportStep(claimedBranchReport(declaration, head, { rows: claimedRows(prRepo), prRepo: prRepo }), { out, err });
}

function branchOfHead(rest: string[], git: (args: string[]) => string): string | null {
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

function claimedReportStep(report: ClaimedBranchReport, { out, err }: { out: (line: string) => void; err: (line: string) => void; }): number | null {
  if (report.ok === null) {
    out(`pr-open: UNCHECKED -- the claimed-row comparison for \`Closes: none\` was skipped: ${report.reason}. CI asks again.\n`);
    return null;
  }
  if (report.ok) return null;
  err(`pr-open: REFUSED -- a claimed row's own pull request cannot declare \`Closes: none\`, because the merge is what closes the row:\n`
    + `${report.reasons.map((reason) => `  ${reason}`).join("\n")}\nNothing was sent (agent-org#744).\n`);
  return EXIT_NOTHING_SENT;
}
