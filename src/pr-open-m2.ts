/**
 * Split out of `src/pr-open.ts` so every part stays within 500 lines (max-lines burndown, module 26 declarations).,Moved: MACHINERY_PATHS, SESSION_LABEL_DESCRIPTION, acceptanceFileStep, acceptanceFilesOnBase, attachSteps, branchName, ensureLabel, headTreeRefusal, heldLine, isOwnerSession, labelAfterCreate, labelCreatedPr, labelStepsAfterCreate, landedThenFailedLine, ownerOfPr, ownerOfTree, referenceName, regionRepository, repositoriesOfDeclared, repositoryOfEntries, repositoryOfEntry, rowOwnerLabel, rowsNamed, treeKeyOf, unstampableRefusal, whereTreeStands. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  closesReferences, extractClosesDeclaration,
} from "./acceptance-commands/acceptance-report-and-closure.ts";
import { extractAcceptanceSection } from "./acceptance-commands/suite-and-checkout-commands.ts";
import {
  ACCEPTANCE_DIR, acceptanceFileForBranch, freeAcceptanceFile, isAcceptanceFile,
} from "./acceptance-file.ts";
import { declaredRegionFiles, splitRegionEntry } from "./region-paths.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { statedRepository } from "./row-file/issue-body-and-region-checks.ts";
import { REPO } from "./project-identity.ts";
import { SESSION_PREFIX } from "./project-vocabulary.ts";
import { INTERACTIVE_SESSION, worktreeOwner } from "./worktree-owner.ts";
import { isLiveSession } from "./arm-pr.ts";
import { rows } from "./plugins/rows.ts";
import { attachFollowUps } from "./gh-ledger.ts";
import {
  EXIT_NOTHING_SENT, defaultGit, diffBaseOf, flagAfter, localDiffReading, messageOf,
  otherRepositoryHeadRefusal,
} from "./pr-open-m1.ts";

/**
 * #2617: a row as its body wrote it -- `#7`, or `owner/repo#7` when it named a repository.
 * @returns
 */
export const referenceName = (reference: import("./acceptance-commands/command-classes-and-declarations.ts").ClosesReference): string => `${reference.repo ?? ""}#${reference.number}`;

/** What a session label made by pr-open says it is for. */
const SESSION_LABEL_DESCRIPTION = "The session that owns the pull request (pr:open)";

/**
 * a11ign#5100: THE PATHS OF THE ORG'S OWN MACHINERY -- the gate, claims, the tick, waking, arming, releases and identities. A change to one ships behind a flag the gate can turn off
 * (`org-health.ts`'s machinery canary), so the pull request must say which flag, what it could hurt and how to undo it. Tests, docs, acceptance records and changesets are not machinery:
 * they change no behaviour a tick can show.
 */
export const MACHINERY_PATHS: readonly RegExp[] = Object.freeze([
  /^src\/work-gate(\.ts|\/)/, /^src\/row-claim(\.ts|\/)/, /^src\/claim-[^/]+\.ts$/,
  /^src\/work-tick[^/]*\.ts$/, /^host\/work-tick\./,
  /^src\/(wake|wakes-per-row|prompt-session)\.ts$/,
  /^src\/(arm-pr|auto-arm-sweep|pr-armed-state|pr-hold|pr-hold-state|merge-queue|merge-guard)\.ts$/, /^src\/merge-guard\//, /^\.github\/workflows\/auto-arm\.yml$/,
  /^src\/release-[^/]+\.ts$/, /^src\/update-tool\.ts$/, /^\.github\/workflows\/release\.yml$/,
  /^src\/host-config\.ts$/, /^host\/gh$/,
  /^src\/(org-health|pr-open|lib\/diff-base)\.ts$/, // the canary and its own enforcement, with the base rule it reads its diff against: a change to any is the one most worth a flag (review of #1014)
]);

export function repositoryOfEntries({ declared, text, code }: { declared: string[]; text: string; code: readonly { key: string; repo: string; }[]; }): string[] {
  const repositories = new Set<string>();
  for (const entry of declared) {
    const repo = repositoryOfEntry(entry, text, code);
    if (repo !== undefined) repositories.add(repo);
  }
  return [...repositories];
}

/**
 * #2617: WHICH DECLARED REPOSITORY THIS TREE IS, by `--repo` (the flag `gh pr` takes to name one), as its key -- the first repository's,
 * the empty key, when the flag is absent or names none the declaration lists. It is what makes a Region entry's prefix mean a tree.
 * @param rest the args handed to `gh pr <mode>`
 * @param [code] the project's code repositories; absent, the declaration's
 * @returns
 */
export function treeKeyOf(rest: string[], code: readonly { key: string; repo: string; }[] = homeProjectDeclaration().code): string {
  const repo = flagAfter(rest, "--repo");
  return code.find((entry) => entry.repo === repo)?.key ?? "";
}

/**
 * agent-org#753: the ONE repository the Regions of the rows a body closes are written against, or null. Pure over `rowBody`.
 * @returns
 */
export function regionRepository(body: string, { rowBody, rootFiles, code = homeProjectDeclaration().code }: {
        rowBody: (number: number, repo?: string) => string; rootFiles?: Set<string>; code?: readonly { key: string; repo: string; }[];
    }): string | null {
  const closes = extractClosesDeclaration(body);
  if (closes.kind !== "closes") return null;
  const repositories = new Set<string>();
  for (const reference of closesReferences(closes)) {
    let text;
    try {
      text = reference.repo === null ? rowBody(reference.number) : rowBody(reference.number, reference.repo);
    } catch (error) {
      void error; // an unread row is `regionStep`'s refusal to make, in its own words
      return null;
    }
    const declared = declaredRegionFiles(text, rootFiles ? { rootFiles } : undefined);
    if (declared === null) return null;
    const repos = repositoriesOfDeclared({ declared, text, code });
    if (repos === null) return null;
    repos.forEach((repo) => repositories.add(repo));
  }
  return repositories.size === 1 ? [...repositories][0] : null;
}

function repositoriesOfDeclared({ declared, text, code }: { declared: string[]; text: string; code: readonly { key: string; repo: string; }[]; }): string[] | null {
  const repositories: string[] = [];
  for (const entry of declared) {
    const repo = repositoryOfEntry(entry, text, code);
    if (repo === undefined) return null;
    repositories.push(repo);
  }
  return repositories;
}

/**
 * agent-org#923: THE REPOSITORY A REGION ENTRY IS READ IN -- the one `regionRepository` and `readRegions` both ask. An entry whose key names one of the
 * project's code repositories is that repository's; a bare path is the row's stated repository, else the project's first. Undefined for a key the
 * project does not declare, which is no repository to read and so is skipped, not refused.
 * @param entry @param {string} text the row's body @param {readonly { key: string, repo: string }[]} code
 * @returns
 */
function repositoryOfEntry(entry: string, text: string, code: readonly { key: string; repo: string; }[]): string | undefined {
  const { key } = splitRegionEntry(entry);
  return key === "" ? (statedRepository(text) ?? code[0]?.repo) : code.find((candidate) => candidate.key === key)?.repo;
}

/**
 * #1344: THE ACCEPTANCE RUNS IN THIS WORKING TREE, SO THE TREE MUST BE THE HEAD BEING OPENED.
 *
 * `checkBody` runs each Acceptance command with no `cwd`, in whatever directory `pr-open` was started, and
 * `--head` is read only to arm. So `create --head B` from a tree on another branch printed
 * `ACCEPTANCE: RAN ... -> pass` for a branch it never tested. Measured 2026-09-13 by `orchestrator`: the same
 * command and body gave 51 tests from #1313's worktree and "# tests 43 / # pass 43" from the primary, and #1343
 * was created on the second.
 *
 * Pure over an injected `git`, and it refuses rather than guesses: a checkout on another branch, a detached
 * HEAD, an unreadable ref, or a tree whose HEAD is not `origin/B`'s commit (behind it, or ahead of it with
 * commits GitHub does not have) each name both sides. `null` when there is nothing to compare: `edit`, or a
 * `create` with no `--head`, where `gh` itself opens the checked-out branch.
 *
 * `origin/B` is the local remote-tracking ref, as fresh as the last fetch or push from this checkout; a push
 * made elsewhere since then reads as a mismatch, which refuses, never as a match.
 *
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param [deps]
 * @param deps.git Pure over an injected `git`, and it refuses rather than guesses: a checkout on another branch, a detached HEAD, an unreadable ref, or a tree whose HEAD is not `origin/B`'s commit (behind it, or ahead of it with commits GitHub does not have) each name both sides.
 * @param deps.crossRepo the string or literal
 * @param deps.branchHead the function
 * @returns the refusal, or null when the tree under test is the head being sent
 */
export function headTreeRefusal(mode: string, rest: string[], { git = defaultGit, crossRepo = null, branchHead }: {
        git?: (args: string[]) => string; crossRepo?: string | null; branchHead?: (repo: string, branch: string) => string | null;
    } = {}): string | null {
  if (mode !== "create") return null;
  const head = flagAfter(rest, "--head");
  if (head === null) return null;
  const read: (args: string[]) => string | null = (args): string | null => { try { return git(args) || null; } catch { return null; } };
  const nothingRan = "Nothing ran and nothing was sent (#1344).";
  const branch = read(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== head) {
    const where = whereTreeStands(read, branch);
    return `pr-open: REFUSED -- --head \`${head}\` but this working tree is on ${where}. The Acceptance runs in `
      + `this tree, so it would report a pass for a branch it never tested. Run pr-open from a worktree on `
      + `\`${head}\`. ${nothingRan}`;
  }
  const local = read(["rev-parse", "HEAD"]);
  // agent-org#753: the pull request opens in ANOTHER repository, whose branch this tree's `origin/<head>` is not a reading of.
  if (crossRepo !== null && branchHead) return otherRepositoryHeadRefusal(head, crossRepo, local, branchHead);
  const remote = read(["rev-parse", `refs/remotes/origin/${head}`]);
  if (local === null || remote === null || local !== remote) {
    return `pr-open: REFUSED -- this tree is on \`${head}\` at \`${local ?? "(unreadable)"}\`, but \`origin/${head}\` `
      + `is \`${remote ?? "(unreadable -- push the branch first)"}\`. The Acceptance would test a tree that is not `
      + `the head GitHub opens; push or pull until they are the same commit. ${nothingRan}`;
  }
  return null;
}

/**
 * How the refusal names where the tree stands when it is not the head being opened: an unreadable checkout, a detached
 * HEAD at the commit it is detached at, or the branch's name.
 * @param read the tree's reader, which answers null for a read that fails
 * @param branch the branch `rev-parse --abbrev-ref HEAD` read, or null when git could not read it
 */
function whereTreeStands(read: (args: string[]) => string | null, branch: string | null): string {
  return branch === null ? "a checkout git could not read"
    : branch === "HEAD" ? `a detached HEAD at \`${read(["rev-parse", "--short", "HEAD"]) ?? "(unknown)"}\``
      : `\`${branch}\``;
}

/**
 * #4386: A CREATE THAT CANNOT NAME ITS OWNER IS REFUSED, BEFORE IT SENDS. `labelAfterCreate` skipped silently for a tree nobody stamped and
 * a row that named no session, and for an owner `isLiveSession` does not know -- and an unlabelled pull request of another repository has no
 * owner the gate can name, so every order about it (agent-org#436: a red check, then a review verdict) went to `ceo` to be routed by hand.
 * The two ways to be stamped: the tree's `.a11y-owner`, or a `Closes <owner/repo>#<n>` line naming a row that carries `session:<name>`.
 * An edit never creates a label, so it is not asked. `null` when the owner is a live session.
 * @param mode @param {string | null} owner
 */
export function unstampableRefusal(mode: string, owner: string | null): string | null {
  const notRefusable = mode !== "create" || (owner !== null && isOwnerSession(owner));
  if (notRefusable) return null;
  const why = owner === null ? "no session could be named as its owner" : `\`${owner}\` is not a live session`;
  return `pr-open: REFUSED -- ${why}, so the pull request would carry no \`${SESSION_PREFIX}*\` label and every order about it would go to \`ceo\` `
    + "(#4386). Either stamp this worktree (`.a11y-owner`, which `row-claim claim` writes, or `atomaut session:claim` in the person's own interactive session) or put `Closes <owner/repo>#<n>` in the body, "
    + `naming a row that carries \`${SESSION_PREFIX}<you>\`. Nothing was sent to GitHub.`;
}

/**
 * The branch, or `detached at <sha>` when there is none. `git rev-parse --abbrev-ref HEAD` returns the
 * literal string `HEAD` on a detached checkout, so the line named a branch that does not exist and told
 * the reader to retry from it. **`gh pr create` fails on a detached HEAD by construction**, so the one
 * shape where this message is guaranteed to be read is the shape where that field was wrong.
 */
export function branchName(fact: (args: string[], fallback: string) => string) {
  const name = fact(["rev-parse", "--abbrev-ref", "HEAD"], "(unknown)");
  return name === "HEAD" ? `detached at ${fact(["rev-parse", "--short", "HEAD"], "(unknown)")}` : name;
}

/**
 * #1479: THE WRITE LANDED AND THE STEP AFTER IT FAILED, said as a partial success. `gh pr create` had already
 * made the PR when the arm threw, and the throw escaped `main`, so Node exited 1: the code this script sets
 * when NOTHING was sent. A caller reading 1 retries the create against a PR that exists. So the line names
 * the branch whose PR exists and the one step to re-run, never the whole command.
 */
export function landedThenFailedLine({ mode, branch, head, step, message }: { mode: string; branch: string; head: string; step: string[]; message: string; }) {
  const command = `gh ${step.join(" ")}`;
  return `pr-open: \`gh pr ${mode}\` LANDED -- the PR for \`${branch}\` at \`${head}\` exists -- but the step after `
    + `it, \`${command}\`, FAILED. Do not re-run pr-open, which would send the ${mode} again; run only `
    + `\`${command}\` once the cause below is gone.\n  ${message.split("\n")[0]}`;
}

/**
 * The line a held call ends the turn with. It says WHAT is true (nothing was sent, the gate makes it, and when), WHAT NOT TO DO (rerun it,
 * ask a human), and, when the follow-ups could not travel with it, the one thing a person must still do.
 */
export function heldLine({ mode, branch, head, entry, attached, arm }: { mode: string; branch: string; head: string; entry: { id: string; resetAt: number; } | null; attached: string | null; arm: boolean; }): string {
  const where = branch.startsWith("detached at ") ? `Detached at \`${head}\`` : `Branch \`${branch}\` at \`${head}\``;
  const when = entry === null ? "after the reset" : `as ${entry.id} after ${new Date(entry.resetAt * 1000).toISOString().slice(11, 19)}Z`;
  const follows = mode === "create" && arm ? " The arm and the session label are held with it and made right after." : "";
  const unattached = attached === null ? "" : `\n  NOT ATTACHED: ${attached}; once the PR exists, arm and label it by hand.`;
  return `pr-open: QUEUED, NOT FAILED -- GitHub is rate-limiting this account, so \`gh pr ${mode}\` was NOT sent; the gate holds it and makes it ${when}.${follows} `
    + `${where}. Do NOT rerun pr-open (that is a second copy) and do not ask a human: the work is finished, and the turn may end.${unattached}\n`;
}

/** @returns what went wrong attaching `steps` to the held call, or null when they are attached (or there was none to attach) */
export function attachSteps(steps: string[][], { entry, attach }: { entry: { dir: string; id: string; } | null; attach: typeof attachFollowUps; }): string | null {
  if (steps.length === 0) return null;
  if (entry === null) return "the entry the wrapper held could not be found, so the arm and the label were NOT attached";
  try {
    attach(entry, steps);
    return null;
  } catch (error) {
    return `the arm and the label could not be attached (${messageOf(error)})`;
  }
}

/**
 * (#4898) A RATE-LIMITED CREATE IS HELD, NOT FAILED, and the steps after it travel with it. The arm and the label name the branch (`--head`, or
 * the tree's own), not a PR number, so they can be written down before the PR exists and made by the gate once the create has been.
 * @param mode the string
 * @param rest the caller's arguments
 * @returns the label's own `gh` argv, preceded by the label's creation when the repository is known not to have it
 */
export function labelStepsAfterCreate(mode: string, rest: string[], { owner, labelExists, branch }: { owner: string | null; labelExists?: (name: string, repo?: string) => boolean; branch: string | null; }): string[][] {
  const steps: string[][] = [];
  for (const args of labelAfterCreate(mode, rest, owner, branch)) {
    const name = `${SESSION_PREFIX}${owner}`;
    const repo = flagAfter(rest, "--repo"); // the same repository `ensureLabel` asks and creates in
    if (labelExists !== undefined && !labelExists(name, ...(repo === null ? [] : [repo]))) {
      steps.push(rows().labelCreateArgs({ name, description: SESSION_LABEL_DESCRIPTION, repo }));
    }
    steps.push(args);
  }
  return steps;
}

/**
 * The owner label after a create, moved out of `sendToGitHub` unchanged but for `ensureLabel`.
 *
 * WARNED, NEVER EXIT 3, AND THAT ASYMMETRY IS THE POINT. An arm that fails leaves a PR that will not
 * merge -- a caller must know. A label that fails leaves a PR that is merely unroutable, which is the
 * state every PR was in before this existed; turning that into EXIT_LANDED_THEN_FAILED would make an
 * author retry, or worse hand-fix, a create that entirely succeeded. The line still prints, because a
 * silently unlabelled PR is how this defect survived 20 merges unnoticed.
 */
export function labelCreatedPr(mode: string, rest: string[], { run, err, owner, labelExists, branch }: {
        run: (args: string[]) => void; err: (line: string) => void; owner: string | null;
        labelExists?: (name: string, repo?: string) => boolean; branch: string | null;
    }) {
  for (const args of labelAfterCreate(mode, rest, owner, branch)) {
    try {
      ensureLabel(`${SESSION_PREFIX}${owner}`, { run, labelExists, repo: flagAfter(rest, "--repo") });
      run(args);
    } catch (error) {
      err(`pr-open: the PR was created but labelling it failed -- ${messageOf(error)}\n`
        + `  It carries no \`${SESSION_PREFIX}*\` label, so a red check on it wakes product-manager rather than its `
        + `author. Apply it by hand: \`gh pr edit <n> --add-label ${SESSION_PREFIX}${owner}\`.\n`);
    }
  }
}

/**
 * THE SESSION LABEL BELONGS ON THE PR AT CREATION, NOT AT ARM -- and arming is the LAST thing that happens.
 *
 * `arm-pr.ts`'s `labelArmedPr` already copies a row's `session:*` onto the PR, but only when the PR is
 * armed (green AND convinced) and only via `closedRowNumbers(prBody)`. Both conditions fail on exactly the
 * population that needs routing:
 *
 *   - A PR that goes RED BEFORE IT IS EVER ARMED is unlabelled BY CONSTRUCTION. The label lands when the PR
 *     is about to merge -- when nobody needs to be told whose it is -- and is missing while it is stuck.
 *   - A PR declaring `Closes: none -- <reason>` (an accepted, merge-blocking-compliant declaration) names no
 *     row at all, so `closedRowNumbers` returns `[]` and `labelArmedPr` returns early. Such a PR is
 *     PERMANENTLY unroutable.
 *
 * Measured 2026-09-21: 11 of the last 20 merged PRs carried no `session:*` label. #1844 -- `orchestrator`'s
 * own nightly-batch scheduler -- went red with no label, so `work-gate.ts`'s `failingChecksOrder` fell back
 * to `product-manager`, whose entire job on that order is to find out whose PR it is and hand it back: an
 * extra session, an extra turn and an extra tick of latency, for a fact that was on disk the whole time.
 *
 * THE FACT IS ALREADY WRITTEN DOWN. `.a11y-owner` in the worktree root names the session that owns this
 * tree (#1128), `pr:open` runs from that tree, and 84 of the 93 worktrees on the agent host carry one. This
 * reads it -- it does not ask anyone to remember anything, which is the only kind of fix that has held in
 * this repository.
 *
 * NOTHING IS INVENTED. An unstamped tree yields no label rather than a guessed one -- `worktree-owner.ts`'s
 * own ruling, that a stamp naming nobody is worse than no stamp, applies with more force here because the
 * wrong session would then be woken for every red check. A retired or unknown owner is likewise refused,
 * for #1000's reason: a claim on the attribution record that no live session can answer for.
 *
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param owner the worktree's stamped session, or null when nobody stamped it
 * @param branch the tree's own branch, which the create was made from
 * @returns
 */
export function labelAfterCreate(mode: string, rest: string[], owner: string | null, branch: string | null = null): string[][] {
  if (mode !== "create" || owner === null) return [];
  if (!isOwnerSession(owner)) return [];
  return rows().labelArgsAfterCreate({ rest, branch, label: `${SESSION_PREFIX}${owner}` });
}

/** A11-464: a session that can own a pull request: a live one, or the person's own interactive session (`session:claim`). */
function isOwnerSession(name: string): boolean {
  return name === INTERACTIVE_SESSION || isLiveSession(name);
}

/**
 * #3639: `gh pr edit --add-label X` of a label the repository does not have is "not found" (read on
 * `session:worker-3510` in agent-org, 2026-10-05), and atomaut has none of the product repository's labels until
 * somebody makes them. So the label is MADE here when GitHub says it is absent. A failure to ask, or to create,
 * propagates to `labelCreatedPr`'s warning rather than being swallowed: the same outage as the missing label.
 * OFF when `labelExists` is not wired, like `rowBody`: the tests call `main` directly and must not reach `gh`.
 */
function ensureLabel(name: string, { run, labelExists, repo = null }: { run: (args: string[]) => void; labelExists?: (name: string, repo?: string) => boolean; repo?: string | null; }) {
  if (labelExists === undefined || labelExists(name, ...(repo === null ? [] : [repo]))) return;
  run(rows().labelCreateArgs({ name, description: SESSION_LABEL_DESCRIPTION, repo }));
}

/**
 * The owner `sendToGitHub` labels with: the tree's stamp when there is one (unchanged), else the named row's. Reading the
 * row costs an API call, so it is asked only of a tree with no stamp and only for a create, and a failure to read it is
 * PRINTED and leaves the PR unlabelled -- as it was before this -- rather than guessing from the rows that did answer.
 * @returns
 */
export function ownerOfPr({ owner = ownerOfTree, rowLabels }: { owner?: () => string | null; rowLabels?: (number: number, repo: string) => string[]; }, { mode, body, rest, err }: { mode: string; body: string; rest: string[]; err: (line: string) => void; }): () => string | null {
  return () => {
    const stamped = owner();
    if (stamped !== null || mode !== "create" || rowLabels === undefined) return stamped;
    try {
      return rowOwnerLabel(body, rest, rowLabels);
    } catch (error) {
      err(`pr-open: the tree has no ${SESSION_PREFIX}* stamp and the row it names could not be read -- ${messageOf(error)}\n`);
      return null;
    }
  };
}

/**
 * The session that stamped the tree this is running in, or null. Separated from `labelAfterCreate` so that
 * function stays pure and testable without a filesystem -- the same split `armAfterCreate` has.
 * @returns
 */
export function ownerOfTree(): string | null {
  try {
    return worktreeOwner(process.cwd());
  } catch {
    return null;
  }
}

/**
 * #3639: THE ROW A PULL REQUEST NAMES CARRIES ITS OWNER, for a tree nobody stamped.
 *
 * `.a11y-owner` is written by `row-claim` into the product repository's trees (260 of 278 stamped, measured
 * 2026-10-05) and by nobody into agent-org's, which are made by hand with `git worktree add` (5 of 207). The
 * fact is written down elsewhere, though: the PR's `Closes` line (or its title) names the row, and the row
 * carries `session:<owner>`. This reads it.
 *
 * NOTHING IS INVENTED, the same ruling as `labelAfterCreate`'s. The result is one owner or null: no row named, a row
 * with no `session:` label, or the rows between them naming two different sessions all yield null, because the wrong
 * session woken for a red check is worse than the unlabelled PR that already costs `product-manager` a turn.
 *
 * @param body the string
 * @param rest the args handed to `gh pr create`; `--title` is read
 * @param rowLabels the labels of one row; a throw is the caller's
 * @returns
 */
export function rowOwnerLabel(body: string, rest: string[], rowLabels: (number: number, repo: string) => string[]): string | null {
  const owners = new Set<string>();
  for (const { repo, number } of rowsNamed(body, rest)) {
    rowLabels(number, repo).forEach((label) => { if (label.startsWith(SESSION_PREFIX)) owners.add(label.slice(SESSION_PREFIX.length)); });
  }
  return owners.size === 1 ? [...owners][0] : null;
}

/**
 * Every row the body's `Closes` line or the title's `owner/repo#N` names, once each. A bare `#N` is the default tracker's,
 * as in `readRegions`: a pull request in atomaut closes a row in the tracker, never an atomaut issue.
 * @param body @param {string[]} rest
 * @returns
 */
function rowsNamed(body: string, rest: string[]): { repo: string; number: number; }[] {
  const declaration = extractClosesDeclaration(body);
  const closed = declaration.kind === "closes" ? closesReferences(declaration) : [];
  const title = flagAfter(rest, "--title") ?? flagAfter(rest, "-t") ?? "";
  const titled = [...title.matchAll(/([\w.-]+\/[\w.-]+)#(\d+)/g)].map((m) => ({ repo: m[1], number: Number(m[2]) }));
  const all = [...closed.map((r) => ({ repo: r.repo ?? REPO, number: r.number })), ...titled];
  return all.filter((row, i) => all.findIndex((o) => o.repo === row.repo && o.number === row.number) === i);
}

/**
 * ADR 0044: A PULL REQUEST ADDS ITS ACCEPTANCE FILE, AND `pr-open` IS WHERE THE AUTHOR LEARNS IT IS MISSING. CI reads the Acceptance from the file
 * the pull request adds under `.acceptance/`; a diff that adds none is refused there (the body is read only for Dependabot, agent-org#519, and
 * a `pr:open` author is never that), so it is refused here with the file's exact name. WHEN THE BODY ALREADY CARRIES AN `Acceptance:` it WRITES that file, because the file's grammar is the body's own:
 * the same parser reads either, so the text moves unchanged and nothing is re-derived. It does not commit: the file must be in the head
 * the reviewer reads, and committing for the author is a decision about their history. An unreadable diff is not accused (`checkBody` says
 * `UNCHECKED` for it), and `null` is "go on". OFF when no `write` is wired, which is every direct caller of `main` and none of the shipped CLI
 * (the entry block passes `writeAcceptanceFile`, as `regionStep` is placed): a test's `git` seam answers one list for every diff, and a refusal
 * inside `main` would have refused the forty tests that never named a file.
 * @param body the string
 * @param rest the caller's arguments
 * @returns
 */
export function acceptanceFileStep(body: string, rest: string[], { git, write, err }: {
    git?: (args: string[]) => string; write?: (path: string, text: string) => void; err: (line: string) => void;
  }): number | null {
  if (!write) return null;
  const diff = localDiffReading(rest, git);
  if (!diff.ok || (diff.added ?? []).some(isAcceptanceFile)) return null;
  const branch = flagAfter(rest, "--head") ?? (git ?? defaultGit)(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const own = acceptanceFileForBranch(branch);
  const base = diffBaseOf(rest, git ?? defaultGit);
  const path = freeAcceptanceFile(branch, acceptanceFilesOnBase(base, git ?? defaultGit));
  const taken = path === own ? "" : `\`${own}\` is already on \`${base}\` from an earlier pull request of this branch; leave it as it is. `;
  const declared = extractAcceptanceSection(body).kind;
  const carries = declared === "commands" || declared === "none";
  if (carries) write(path, body);
  err(`pr-open: REFUSED -- the diff adds no file under ${ACCEPTANCE_DIR}, and CI reads the Acceptance from the file a pull request adds `
    + `(ADR 0044). ${carries ? `Wrote ${path} from the body's own sections; \`git add\` it, commit and push, then run pr-open again`
      : `Create ${path} with the \`Acceptance:\` section (and \`Refutation\`/\`Mutation\` if you have them), commit and push, then run pr-open again`}. `
    + `${taken}\`Closes\` stays in the body. Nothing was sent.\n`);
  return EXIT_NOTHING_SENT;
}

/**
 * The acceptance files the base already holds, read once from its tree. A capture under `.acceptance/captures/` is not one (`isAcceptanceFile`).
 * AN UNREADABLE BASE IS EMPTY, not a refusal: a git hiccup is not the author's to fix (the rule `localDiffReading` follows), and the step then
 * names the branch's own file as it always did.
 * @param base the ref the pull request's diff is taken against
 * @param git the seam that runs one git command
 */
function acceptanceFilesOnBase(base: string, git: (args: string[]) => string): Set<string> {
  try {
    return new Set(git(["ls-tree", "-r", "--name-only", "-z", base, "--", ACCEPTANCE_DIR]).split("\0").filter(isAcceptanceFile));
  } catch (error) {
    void error;
    return new Set();
  }
}
