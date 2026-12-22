/**
 * Split out of `src/pr-open.ts` so every part stays within 500 lines (max-lines burndown, module 32 declarations).,Moved: BareClosesDeps, EXIT_LANDED_THEN_FAILED, EXIT_QUEUED, HeadRefusalDeps, HeldInQueueDeps, InvocationDeps, OpenPull, OwnerSendDeps, PR_OPEN_ENV, QUEUED_TO, REFS_LINE, RegionRow, SendFailureDeps, bareClosesRefusal, beforeBodyCheck, checkRegion, defaultGh, heldInQueue, invocationOf, namesRow, otherHalfOfRow, otherHalfRefusal, otherRepositoryOf, readQueuedEntry, readRegions, refusalOfOtherRepo, regionStep, sendFailure, sendToGitHub, treeWhere, usage, writeErr. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closesReferences, extractClosesDeclaration,
} from "./acceptance-commands/acceptance-report-and-closure.ts";
import { declaredRegionFiles, splitRegionEntry } from "./region-paths.ts";
import {
  outsideRegionDeclarations, regionPassLine, regionRefusalText, standingAgainstRegion,
} from "./pr-open-region.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { statedRepository } from "./row-file/issue-body-and-region-checks.ts";
import { REPO } from "./project-identity.ts";
import { referencesInReason } from "./merged-row-open-incident.ts";
import { rows } from "./plugins/rows.ts";
import { QUEUED_EXIT, attachFollowUps } from "./gh-ledger.ts";
import { type ClaimedRow, type ClaimedRows } from "./closes-mismatch-check.ts";
import { ticketChecks, type TicketContext } from "./ticket-mode/pr-open-ticket.ts";
import {
  EXIT_NOTHING_SENT, armAfterCreate, bodyFromArgs, ciPendingLine, claimedRowStep, defaultGit,
  diffBaseOf, flagAfter, localDiffReading, messageOf, originRepoOf, repoFlagHint,
  sendFailureLine,
} from "./pr-open-m1.ts";
import {
  attachSteps, branchName, heldLine, labelCreatedPr, labelStepsAfterCreate, landedThenFailedLine,
  ownerOfTree, referenceName, regionRepository, repositoryOfEntries, treeKeyOf,
} from "./pr-open-m2.ts";

export const EXIT_LANDED_THEN_FAILED = 3;

export const EXIT_QUEUED = QUEUED_EXIT;

/** agent-org#923: one row the body closes, as its Region reads: the repositories its entries are read in, in no order. */
type RegionRow = { reference: import("./acceptance-commands/command-classes-and-declarations.ts").ClosesReference; name: string; repositories: string[]; };

/** agent-org#923: an open pull request, as the other half of a row reads it: its number and its body. */
export type OpenPull = { number: number; body: string; };

/** agent-org#923: a `Refs` line of a pull request body, which names a row without closing it. */
const REFS_LINE = /^\s*Refs\b.*$/gm;

/** @param {string[]} args */
export const PR_OPEN_ENV = "A11Y_PR_OPEN";

/** (#4898) WHERE `plugins/github/wrapper/gh` LEAVES THE QUEUE ENTRY IT HELD: `<queue dir> TAB <id> TAB <reset epoch>`, written only for a call it queued. */
const QUEUED_TO = join(tmpdir(), `pr-open-queued-${process.pid}`);

/** How a refusal names the tree's position: an unreadable checkout, a detached HEAD, or the branch. @param {string | null} branch */
export const treeWhere = (branch: string | null) => (branch === null ? "a checkout git could not read"
  : branch === "HEAD" ? "a detached HEAD" : `\`${branch}\``);

/** The readers the invocation is asked of: git, the row body, the project's code, and the branch head. */
type InvocationDeps = {
  git?: (args: string[]) => string; rowBody?: (number: number, repo?: string) => string; rootFiles?: Set<string>;
  code?: readonly { key: string; repo: string; }[]; branchHead?: (repo: string, branch: string) => string | null;
};

/**
 * The invocation `main` checks and sends: the mode, the body, the args `gh` is handed, and the repository a row's
 * Region opens the pull request in (agent-org#753: a row whose Region names another repository opens its pull request
 * THERE, so the branch is asked of that repository), or the refusal to send it with: `create`/`edit` is the only mode,
 * and --body or --body-file is required -- this wrapper checks the body before gh sends it, and cannot check a body it
 * was never given.
 * @param argv the CLI's arguments
 * @param deps the readers the invocation is asked of
 */
export function invocationOf(argv: string[], deps: InvocationDeps): { mode: string; body: string; rest: string[]; crossRepo: string | null; } | { refusal: string; } {
  const [mode, ...given] = argv;
  if (mode !== "create" && mode !== "edit") return { refusal: usage() };
  const body = bodyFromArgs(given);
  if (body === null) return { refusal: `pr-open ${mode}: --body or --body-file is required -- this wrapper checks the body before gh sends it, and cannot check a body it was never given. Use \`gh pr ${mode}\` directly, unguarded, for an interactive editor session.\n` };
  const crossRepo = otherRepositoryOf(mode, given, body, deps);
  return { mode, body, crossRepo, rest: crossRepo !== null && flagAfter(given, "--repo") === null ? [...given, "--repo", crossRepo] : given };
}

/** The refusals' seams: the invocation's mode, args and body, and the readers each refusal asks. */
export type HeadRefusalDeps = {
  mode: string; rest: string[]; body: string; git?: (args: string[]) => string; crossRepo: string | null;
  branchHead?: (repo: string, branch: string) => string | null; prHead?: (repo: string, number: string) => { ref: string; oid: string; } | null;
  login?: () => string; lanes?: { lanes: import("./lane-ownership.ts").Lane[]; } | null; ticket?: TicketContext; owner?: () => string | null;
};

/** The send's seams: the invocation's mode, args and body, the ticket if any, and the seams the send and its label ask. */
export type OwnerSendDeps = {
  mode: string; rest: string[]; body: string; ticket?: TicketContext; owner?: () => string | null; rowLabels?: (number: number, repo: string) => string[];
  labelExists?: (name: string, repo?: string) => boolean; run?: (args: string[]) => void; git?: (args: string[]) => string;
  runMutation: (command: string) => number; out: (line: string) => void; err: (line: string) => void;
};

/**
 * The checks made before the body is read, in the places they always ran: a row's Region and claim (#2417, agent-org#744), or a ticket run's owner,
 * draft policy, Region and changeset (A11-74). A refusal is printed and its exit code returned; a passing check prints its note. `null` is "go on".
 * @param mode the string
 * @param rest the caller's arguments
 * @param body the row body, or the ticket run's, the checks read
 * @returns
 */
export function beforeBodyCheck(mode: string, rest: string[], body: string, { ticket, git, rootFiles, rowBody, code, openPulls, claimedRows, out, err }: {
    ticket?: TicketContext; git?: (args: string[]) => string; rootFiles?: Set<string>; rowBody?: (number: number, repo?: string) => string;
    code?: readonly { key: string; repo: string; }[]; openPulls?: (repo: string) => OpenPull[] | null; claimedRows?: (prRepo: string) => ClaimedRow[] | ClaimedRows | null;
    out: (line: string) => void; err: (line: string) => void;
}): number | null {
  if (ticket === undefined) {
    return regionStep(body, rest, { git, rowBody, rootFiles, code, openPulls: mode === "create" ? openPulls : undefined, out, err })
      ?? claimedRowStep(body, rest, { git, code, claimedRows, out, err });
  }
  const checked = ticketChecks(mode, rest, body, ticket, { git: git ?? defaultGit, base: diffBaseOf(rest, git ?? defaultGit),
    diff: localDiffReading(rest, git), rootFiles });
  for (const note of checked.notes) out(`${note}\n`);
  if (checked.refusal !== null) {
    err(`${checked.refusal}\n`);
    return EXIT_NOTHING_SENT;
  }
  return null;
}

/**
 * #2417: `checkRegion` in `main`'s terms: prints its note, or its refusal, and returns the exit code only for a refusal.
 * OFF when no `rowBody` is wired, which is every direct caller of `main` and none of the shipped CLI: the entry block
 * passes the real reader (#1352's `launchGate` is placed the same way, and `pr-open-region.test.ts` pins the wiring).
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
function regionStep(body: string, rest: string[], { git, rowBody, rootFiles, code, openPulls, out, err }: {
        git?: (args: string[]) => string; rowBody?: (number: number, repo?: string) => string; rootFiles?: Set<string>;
        code?: readonly { key: string; repo: string; }[]; openPulls?: (repo: string) => OpenPull[] | null;
        out: (line: string) => void; err: (line: string) => void;
    }): number | null {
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
 * @param body the string
 * @param rest the args handed to `gh pr <mode>`
 * @param deps `code` is the project's code
 *   repositories, for which one THIS tree is (`--repo`); `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 * @param deps.git THE REGION CHECK (#2417), pure over its seams: the row's body (`rowBody`, GitHub) and the diff (`git`, the local tree, which #1344/#1446 already require to be the head being sent).
 * @param deps.rowBody THE REGION CHECK (#2417), pure over its seams: the row's body (`rowBody`, GitHub) and the diff (`git`, the local tree, which #1344/#1446 already require to be the head being sent).
 * @param deps.rootFiles the Set
 * @param deps.code `code` is the project's code repositories, for which one THIS tree is (`--repo`)
 * @param deps.openPulls `openPulls` is wired for `create` only, and OFF when absent (agent-org#923)
 * @returns
 */
export function checkRegion(body: string, rest: string[], { git = defaultGit, rowBody, rootFiles, code, openPulls }: {
        git?: (args: string[]) => string; rowBody: (number: number, repo?: string) => string; rootFiles?: Set<string>;
        code?: readonly { key: string; repo: string; }[]; openPulls?: (repo: string) => OpenPull[] | null;
    }): { refusal: string | null; note: string | null; } {
  const closes = extractClosesDeclaration(body);
  if (closes.kind === "none") {
    return { refusal: null, note: "REGION: not checked -- `Closes: none` names no row, so there is no Region to read." };
  }
  if (closes.kind !== "closes") return { refusal: null, note: null };
  const references = closesReferences(closes);
  const prRepo = flagAfter(rest, "--repo") ?? REPO;
  const bare = bareClosesRefusal({ rest, references, git, code });
  if (bare !== null) return bare;
  const rows = references.map(referenceName).join(", ");
  const treeKey = treeKeyOf(rest, code);
  const read = readRegions(references, { rowBody, rootFiles, tree: { key: treeKey, repo: prRepo }, code: code ?? homeProjectDeclaration().code });
  if (read.kind === "no-section") {
    return { refusal: null, note: `REGION: not checked -- row ${read.row} has no Region section to read.` };
  }
  if (read.kind === "unread") {
    return { refusal: `pr-open: REFUSED -- ${read.why}, so the diff cannot be checked against ${rows}'s Region. `
      + "Retry once GitHub answers. Nothing was sent to GitHub (#2417).", note: null };
  }
  // agent-org#923: the other half of a row that spans repositories is asked before the diff. Its refusal is about the row, not the diff.
  const otherHalf = openPulls ? otherHalfRefusal(read.rows, { prRepo, openPulls }) : null;
  if (otherHalf !== null) return { refusal: otherHalf, note: null };
  const base = `origin/${flagAfter(rest, "--base") ?? "main"}`;
  let changed: string[];
  try {
    changed = git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]).split("\0").filter(Boolean);
  } catch (error) {
    return { refusal: `pr-open: REFUSED -- could not read the diff ${base}...HEAD (${messageOf(error).split("\n")[0]}), `
      + `so ${rows}'s Region cannot be checked. Nothing was sent to GitHub (#2417).`, note: null };
  }
  const { declared, malformed } = outsideRegionDeclarations(body);
  const standing = changed.map((file) => standingAgainstRegion(file, { region: read.region, declared, treeKey }));
  const outside = changed.filter((_file, index) => standing[index] === "outside");
  if (outside.length > 0) {
    const hint = repoFlagHint(rest, prRepo, { git, code });
    return { refusal: regionRefusalText({ rows, outside, region: read.region, base, malformed }) + hint, note: null };
  }
  return { refusal: null, note: regionPassLine({ rows, changed, standing, base }) };
}

/** The bare-Closes check's seams: the caller's arguments, the rows the body closes, and the readers the repository's name asks. */
type BareClosesDeps = {
  rest: string[]; references: import("./acceptance-commands/command-classes-and-declarations.ts").ClosesReference[];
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
  const bareRepo = flagAfter(deps.rest, "--repo") ?? originRepoOf(deps.git, deps.code ?? homeProjectDeclaration().code) ?? REPO;
  const bare = bareRepo === REPO ? undefined : deps.references.find((reference) => reference.repo === null);
  if (bare) return { refusal: `pr-open: REFUSED -- \`Closes #${bare.number}\` names an issue of ${bareRepo}, not a row of ${REPO}. Write \`Closes ${REPO}#${bare.number}\`. Nothing was sent (#2995).`, note: null };
  return null;
}

/**
 * agent-org#923: A `Closes` OF A ROW WHOSE REGION SPANS SEVERAL REPOSITORIES IS REFUSED while another repository's open pull request names that row,
 * because that half is still open: a11ign#4969 closed its row with the second half unmerged. Only `create` asks, and the refusal says what to write
 * instead (`Closes: none -- first half of <row>`). A repository whose open pull requests cannot be listed REFUSES too, as an unread row does: an
 * empty answer after a failed read would pass exactly when GitHub is down. Every repository of the Region but this tree's is asked.
 * @param rows @param {{ prRepo: string, openPulls: (repo: string) => OpenPull[] | null }} deps
 * @returns
 */
function otherHalfRefusal(rows: RegionRow[], { prRepo, openPulls }: { prRepo: string; openPulls: (repo: string) => OpenPull[] | null; }): string | null {
  for (const row of rows) {
    if (row.repositories.length < 2) continue;
    // Qualified in the refusal, because a bare `#N` in another repository's pull request reads as THAT repository's row.
    const key = `${row.reference.repo ?? REPO}#${row.reference.number}`;
    const refusal = otherHalfOfRow({ row, key, prRepo, openPulls });
    if (refusal !== null) return refusal;
  }
  return null;
}

function otherHalfOfRow({ row, key, prRepo, openPulls }: { row: RegionRow; key: string; prRepo: string; openPulls: (repo: string) => OpenPull[] | null; }): string | null {
  const spans = row.repositories.join(" and ");
  for (const repo of row.repositories) {
    if (repo === prRepo) continue;
    const refusal = refusalOfOtherRepo({ row, repo, spans, key, openPulls });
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
  if (holder !== undefined) {
    return `pr-open: REFUSED -- ${row.name}'s Region spans ${spans}, and ${repo}#${holder.number} is open and names ${key}, so a \`Closes\` of ${key} here `
      + `would close the row while that half is still open. Write \`Closes: none -- first half of ${key}\` in this pull request instead, and close the row `
      + "from the pull request that finishes its last half. Nothing was sent to GitHub (agent-org#923).";
  }
  return null;
}

/**
 * agent-org#923: whether an open pull request NAMES the row `rowKey` (`owner/repo#N`): its `Closes` list, a `Closes: none` reason, or a `Refs` line. A
 * bare number is the pull request's own repository's, as GitHub reads it (`pullRepo`), so it names the row only from the row's repository.
 * @param pull @param {string} rowKey @param {string} pullRepo the repository the pull request is open in
 * @returns
 */
function namesRow(pull: OpenPull, rowKey: string, pullRepo: string): boolean {
  const declaration = extractClosesDeclaration(pull.body);
  const closed = declaration.kind === "closes" ? closesReferences(declaration) : declaration.kind === "none" ? referencesInReason(declaration.reason) : [];
  const referenced = [...pull.body.matchAll(REFS_LINE)].flatMap(([line]) => referencesInReason(line));
  return [...closed, ...referenced].some((reference) => `${reference.repo ?? pullRepo}#${reference.number}`.toLowerCase() === rowKey.toLowerCase());
}

/**
 * The union of the Regions of the rows a body closes, read through `region-paths.ts`. A row whose body cannot be
 * read is `unread` (refuse: absence is not proof the diff is inside), and one with no Region section at all is
 * `no-section` (nothing to compare against, said aloud).
 *
 * #2617: a row is read from the repository the body NAMES (`Closes owner/repo#N`) and from the default tracker when it names none, so
 * `rowBody` is called with the repository only for a qualified row -- a bare one is asked exactly as before. `row` in a `no-section` is the
 * row as written (`#7`, `owner/repo#7`).
 * @param references
 * #3083: a row that STATES its repository (`statedRepository`) and is opened in THAT repository's tree (`tree.repo`, the `--repo`) wrote its
 * bare paths relative to that root, so they are read as its key's; stated or opened elsewhere, a bare path is the first repository's as ever.
 * #1182: and so does a row QUALIFIED to that repository (`Closes owner/repo#N`) when its body states none.
 * @returns
 */
function readRegions(references: import("./acceptance-commands/command-classes-and-declarations.ts").ClosesReference[], { rowBody, rootFiles, tree, code = homeProjectDeclaration().code }: { rowBody: (number: number, repo?: string) => string; rootFiles?: Set<string>; tree: { key: string; repo: string | undefined; }; code?: readonly { key: string; repo: string; }[]; }): { kind: "region"; region: string[]; rows: RegionRow[]; } | { kind: "unread"; why: string; } | { kind: "no-section"; row: string; } {
  const union: Set<string> = new Set();
  const rows: RegionRow[] = [];
  for (const reference of references) {
    const name = referenceName(reference);
    let text;
    try {
      text = reference.repo === null ? rowBody(reference.number) : rowBody(reference.number, reference.repo);
    } catch (error) {
      return { kind: "unread", why: `could not read row ${name}'s body (${messageOf(error).split("\n")[0]})` };
    }
    // `declaredRegionFiles` reads `origin/main`'s root files by default; an injected set spares a test that git call.
    const declared = declaredRegionFiles(text, rootFiles ? { rootFiles } : undefined);
    if (declared === null) return { kind: "no-section", row: name };
    // #1182: a row QUALIFIED to this tree's repository (`Closes owner/repo#N`) is that repository's row even when its body does not say so, so
    // its bare paths are that tree's. A sentence the body states wins over the qualifier, as #3083 pinned.
    const keyBare = tree.key !== "" && (statedRepository(text) ?? reference.repo) === tree.repo;
    for (const path of declared) union.add(keyBare && splitRegionEntry(path).key === "" ? `${tree.key}:${path}` : path);
    rows.push({ reference, name, repositories: repositoryOfEntries({ declared, text, code }) });
  }
  return { kind: "region", region: [...union], rows };
}

/**
 * agent-org#753: THE REPOSITORY A PULL REQUEST OPENS IN WHEN IT IS NOT THIS TREE'S, or null when it is (or when nothing can say). The one
 * single repository the Regions of the rows the body closes name -- `atomaut:src/x.ts` is the declared repository keyed `agent-org`, a bare
 * path is the row's stated repository or else the project's first -- or an explicit `--repo`, which outranks it. Compared with the repository
 * this tree's `origin` is; `Closes: none`, a row that cannot be read or has no Region, and Regions spread over several repositories name none,
 * and the tree's own `origin/<head>` is read as ever. OFF when no `branchHead` is wired, which is every direct caller of `main` (the entry block wires it).
 * @param mode the string
 * @param rest the caller's arguments
 * @param body the row body whose Regions name the repository
 * @returns
 */
export function otherRepositoryOf(mode: string, rest: string[], body: string, { git = defaultGit, rowBody, rootFiles, code, branchHead }: {
        git?: (args: string[]) => string; rowBody?: (number: number, repo?: string) => string; rootFiles?: Set<string>;
        code?: readonly { key: string; repo: string; }[]; branchHead?: (repo: string, branch: string) => string | null;
    }): string | null {
  if (mode !== "create" || !branchHead || flagAfter(rest, "--head") === null) return null;
  const target = flagAfter(rest, "--repo") ?? (rowBody ? regionRepository(body, { rowBody, rootFiles, code }) : null);
  if (target === null) return null;
  let slug: string | undefined;
  try {
    slug = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/.exec(git(["remote", "get-url", "origin"]))?.[1];
  } catch (error) {
    void error; // an origin that cannot be read is no proof the tree is the target's, so GitHub is asked about the target
  }
  return slug !== undefined && slug.toLowerCase() === target.toLowerCase() ? null : target;
}

function usage() {
  return "Usage:\n"
    + "  node packages/agent-org/src/pr-open.ts create <gh pr create args...>   (checks --body/--body-file first)\n"
    + "  node packages/agent-org/src/pr-open.ts edit <pr-number> <gh pr edit args...>   (same check, same refusal)\n";
}

/**
 * The spawn, with its deps injected so the failure path has a test. `head` and `branch` are read only
 * when something has already gone wrong, so the happy path pays nothing for them.
 * @param mode the string
 * @param rest
 * `arm` false (a ticket-mode run, which never merges) sends the create and nothing after it: no arm, and no label where `owner` names none.
 * @param [deps]
 * @param deps.run the function
 * @param deps.git the function
 * @param deps.err the function
 * @param deps.owner the function
 * @param deps.labelExists the function
 * @param deps.queued the function
 * @param deps.attach the attach
 * @param deps.arm the boolean
 * @returns the header's exit code: 0, EXIT_NOTHING_SENT, or EXIT_LANDED_THEN_FAILED
 */
export function sendToGitHub(mode: string, rest: string[],
  { run = defaultGh, git = defaultGit, err = writeErr, owner = ownerOfTree, labelExists, queued = readQueuedEntry, attach = attachFollowUps, arm = true }: {
      run?: (args: string[]) => void; git?: (args: string[]) => string;
      err?: (line: string) => void; owner?: () => string | null; labelExists?: (name: string, repo?: string) => boolean;
      queued?: () => { dir: string; id: string; resetAt: number; } | null; attach?: typeof attachFollowUps; arm?: boolean;
  } = {}): number {
  // AN ERROR HANDLER THAT CAN ITSELF ERROR IS THE ONE PLACE A THROW COSTS THE MOST (worker-capture,
  // #1283). Both reads sat here unguarded, so a failing `git` -- a GIT_DIR pointing elsewhere, a stale
  // gitdir file, the CLI run from outside the checkout -- replaced this message with a raw throw that
  // carries git's error and LOSES gh's cause entirely. Worse than the 24-line dump it replaced, which
  // at least contained the answer.
  const fact: (args: string[], fallback: string) => string = (args, fallback): string => { try { return git(args) || fallback; } catch { return fallback; } };
  const head = () => fact(["rev-parse", "--short", "HEAD"], "(unknown)");
  const eightCharHead = () => fact(["rev-parse", "--short=8", "HEAD"], "(unknown)");
  // Read ONCE per create, and only after the create has been attempted: the arm and the label must name the same branch even
  // if the checkout moves mid-call, and no other mode pays a git read it never uses.
  let branchRead: { value: string | null } | null = null;
  const branch = (): string | null => {
    if (mode !== "create") return null;
    if (branchRead === null) { const b = fact(["rev-parse", "--abbrev-ref", "HEAD"], ""); branchRead = { value: b === "" || b === "HEAD" ? null : b }; }
    return branchRead.value;
  };
  try {
    run(rows().pullWriteArgs(mode, rest));
  } catch (error) {
    return sendFailure({ mode, rest, error, fact, head, branch, owner, labelExists, queued, attach, arm, err });
  }
  // `armAfterCreate` returns a WHOLE `gh` argv (`["pr", "merge", ...]`) and `run` is `gh` with its args as
  // given -- `args.slice(1)` stripped `pr` and spawned `gh merge`, an unknown command, after every ready
  // create since #1277, so the wrapper exited 1 on a PR that already existed.
  for (const args of arm ? armAfterCreate(mode, rest, branch()) : []) {
    // #1479: the create has LANDED by here, so a failure is a partial success with its own code.
    try {
      run(args);
    } catch (error) {
      err(`${landedThenFailedLine({ mode, branch: branchName(fact), head: head(),
        step: args, message: messageOf(error) })}\n`);
      return EXIT_LANDED_THEN_FAILED;
    }
  }
  labelCreatedPr(mode, rest, { run, err, owner: owner(), labelExists, branch: branch() });
  // #2929: only a create that LANDED and was armed -- the failed create and the failed arm returned above with their
  // own line, and this one never stands in for either. Last, so it is the line still on screen when the turn ends.
  if (mode === "create") err(ciPendingLine({ head: eightCharHead() }));
  return 0;
}

/** `err` returns nothing, so a caller collecting lines cannot accidentally satisfy it with a length.
 */
export const writeErr = (line: string) => { process.stderr.write(line); };

/**
 * `plugins/github/wrapper/gh` refuses `gh pr create` unless this variable is set (#4397), so the one create that may pass is this tool's. It is set on the `gh`
 * child alone: the row's Acceptance command runs from `process.env`, which never carries it.
 */
export const defaultGh = (args: string[]) => {
  rmSync(QUEUED_TO, { force: true });
  // A11-160: the code host starts `gh` -- with this terminal for its streams, no bound on it, and the two variables the wrapper reads set on the child alone.
  rows().runnerWith({ inherit: true, env: { [PR_OPEN_ENV]: "1", A11Y_GH_QUEUED_TO: QUEUED_TO } })(args);
};

/** The refused create's seams: the create's mode and args, the throw, the tree's reads, and the seams the hold's steps ask. */
type SendFailureDeps = {
  mode: string; rest: string[]; error: unknown; fact: (args: string[], fallback: string) => string; head: () => string;
  branch: () => string | null; owner: () => string | null; labelExists?: (name: string, repo?: string) => boolean;
  queued: () => { dir: string; id: string; resetAt: number; } | null; attach: typeof attachFollowUps; arm: boolean; err: (line: string) => void;
};

/**
 * The line a create `gh` refused gets, and its exit code: the hold's, when the queue holds it (EXIT_QUEUED), and the
 * failure's for every other throw.
 * @param deps the create's mode and args, the throw, the tree's reads, and the seams the hold's steps ask
 */
function sendFailure(deps: SendFailureDeps): number {
  if ((deps.error as { status?: number })?.status === EXIT_QUEUED) return heldInQueue({ mode: deps.mode, rest: deps.rest, arm: deps.arm, branch: deps.branch, owner: deps.owner, labelExists: deps.labelExists, queued: deps.queued, attach: deps.attach, fact: deps.fact, head: deps.head, err: deps.err });
  deps.err(`${sendFailureLine({ mode: deps.mode, branch: branchName(deps.fact), head: deps.head(), message: messageOf(deps.error) })}\n`);
  return EXIT_NOTHING_SENT;
}

/** The queue hold's seams: the create's mode and args, the hold's seams, and the tree's reads. */
type HeldInQueueDeps = {
  mode: string; rest: string[]; arm: boolean; branch: () => string | null; owner: () => string | null;
  labelExists?: (name: string, repo?: string) => boolean; queued: () => { dir: string; id: string; resetAt: number; } | null;
  attach: typeof attachFollowUps; fact: (args: string[], fallback: string) => string; head: () => string; err: (line: string) => void;
};

/**
 * The line and exit code for a create `gh` held in the queue: the hold's steps, the entry the queue read -- read once,
 * because reading it consumes the file the wrapper left -- and EXIT_QUEUED.
 * @param deps the create's mode and args, the hold's seams, and the tree's reads
 */
function heldInQueue(deps: HeldInQueueDeps): number {
  const steps = deps.mode === "create" ? [...(deps.arm ? armAfterCreate(deps.mode, deps.rest, deps.branch()) : []), ...labelStepsAfterCreate(deps.mode, deps.rest, { owner: deps.owner(), labelExists: deps.labelExists, branch: deps.branch() })] : [];
  const entry = deps.queued();
  deps.err(heldLine({ mode: deps.mode, branch: branchName(deps.fact), head: deps.head(), entry, attached: attachSteps(steps, { entry, attach: deps.attach }), arm: deps.arm }));
  return EXIT_QUEUED;
}

/** @returns the entry the last `gh` call was held as, or null when none was (or an older wrapper left no file) */
export function readQueuedEntry(path: string = QUEUED_TO): { dir: string; id: string; resetAt: number; } | null {
  try {
    const text = readFileSync(path, "utf8");
    rmSync(path, { force: true }); // consumed: it is a per-process note, not a record, and the next call must not read this one's
    const [dir, id, resetAt] = text.trim().split("\t");
    return dir && id && Number.isFinite(Number(resetAt)) ? { dir, id, resetAt: Number(resetAt) } : null;
  } catch {
    return null; // no file is "not held", which the caller words; there is nothing to guess at
  }
}
