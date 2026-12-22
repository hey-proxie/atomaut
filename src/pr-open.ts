#!/usr/bin/env node
// @ts-check
// command: check a PR body's Acceptance/Closes with the tree's own parser before gh pr create/edit sends it
//
// pr:open / pr:edit -- refusing with the parser's own message (#746).
//
// FOUR PRS WENT RED ON THE BODY IN ONE DAY, four authors, four different modes, none of them a defect in
// the change: #708 a DUPLICATE Acceptance section, #723 prose in the Acceptance section (then Closes
// missing), #727 a pipe the file pre-check cannot parse, #736 the section under a `## Verified` heading
// instead of `## Acceptance`. Every one cost a CI round. The parser (`packages/agent-org/src/acceptance-commands.ts`)
// was right in all four cases -- the defect is only that its answer arrives four minutes and one CI round
// after the mistake, instead of at the moment `gh pr create`/`gh pr edit` is about to send the body.
//
// NO SECOND PARSER. `checkBody` below iterates `CI_BODY_REPORTS` (#3209) -- the exact
// functions `packages/agent-org/src/acceptance-commands.ts`'s own CLI entry (the "acceptance / run" CI job) calls --
// never a local regex re-deriving "is this body valid". A second implementation of that question would
// drift from the first, which is this repository's most-repeated defect and would produce the worst
// possible outcome here: a body that passes this wrapper and fails in CI, exactly the situation being
// fixed. `packages/agent-org/src/acceptance-commands.ts` is therefore NOT touched by this file -- it is imported, not
// duplicated.
//
// WHAT THIS DOES NOT DO: a PR body edited in the web UI -- where a `## Verified` heading is most likely to
// be typed -- is not checked. This closes the path the fleet actually uses (`gh pr create`/`gh pr edit`
// from a script); the web form remains unguarded, the mirror of #735 (the row template's own web-form-vs-
// `gh issue create` gap).
//
// A DIFF OUTSIDE THE ROW'S REGION IS REFUSED TOO (#2417, ceo on #928, ruling 3). Three reviews were spent on a
// path the row never declared (#2253 twice, #2408), each after the PR had reached a reviewer. The Region is read
// from the row the body's `Closes #N` names, through `region-paths.ts` -- the leaf the claim rules already
// import, never a second parser of what counts as a path. The way through is a declared line, never an override:
// `Outside-Region: <path> — <reason>`, em dash required. The wiring lives in the ENTRY block, like #1352's
// `launchGate`: the row's body is read from GitHub, and the tests that call `main` directly must not reach it.
//
// A PULL REQUEST ON A CLAIMED ROW'S BRANCH CANNOT DECLARE `Closes: none` (agent-org#744): the same refusal CI's closes-mismatch check makes, read
// from every declared tracker, told here before anything is sent. Wired in the entry block, like the Region's.
//
// A TICKET-MODE RUN (`ATOMAUT_TICKET`, A11-74) HAS A TICKET IN THE TRACKER AND NO ROW, CLAIM OR SESSION. The entry block reads the ticket first
// (`ticket-mode/pr-open-ticket.ts`), and the checks it makes are that module's: the Region from the ticket's description and plan files, `Refs <KEY>`
// or `Closes <KEY>` in place of `Closes #N`, the owner the run itself, the machine's drafts setting from its ready mark, and a changeset. Nothing is
// armed or labelled, because a ticket worker never merges. A ticket that cannot be read refuses the create. With `ATOMAUT_TICKET` unset, none of
// this runs, and the row's checks are the ones above; on a ticket-only host (no project, so no row) the command refuses by name instead (HEY-150).
//
// EXIT CODES (#1479). A caller must be able to tell a refusal from a partial success, because they need
// opposite next steps: retry the command, or never retry it.
//   0  the body passed, `gh pr <mode>` ran, and a ready create was armed.
//   1  nothing was sent: the head or the body was refused, or `gh pr <mode>` itself failed. Retry unchanged.
//   2  usage: no `create`/`edit`, or no --body/--body-file. Nothing ran.
//   3  `gh pr create` LANDED and the step after it failed, so the PR exists. Do not retry pr-open; run only
//      the step the error line names. Before #1479 that throw escaped `main` and Node exited 1 for a PR
//      that existed.
//  75  (#4898) GitHub refused the call for a RATE LIMIT and `plugins/github/wrapper/gh` HELD it: it is not sent and not failed. The gate makes it
//      after the reset, then arms the PR and labels it. Do NOT retry pr-open (that is a second copy) and do not ask a human.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { extractMutationSection } from "./acceptance-commands/acceptance-report-and-closure.ts";
import { writeAcceptanceFile } from "./acceptance-file.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "./project-config.ts";
import { REPO } from "./project-identity.ts";
import { launchGate } from "./board-snapshot-scope.ts";
import { INTERACTIVE_SESSION } from "./worktree-owner.ts";
import { laneAuthorshipRefusal, loadLanes, reviewOnlyPathsIn } from "./lane-ownership.ts";
import { declarationRefusal } from "./hand-fix-ledger.ts";
import { openPullsOf } from "./ticket-port/open-pulls.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";
import { gh as ghRead } from "./board-data.ts";
import { readVerifyStamp } from "./verify-stamp.ts";
import {
  lookupClaimedRowsOfTrackers, trackerReposFor, type ClaimedRow, type ClaimedRows,
} from "./closes-mismatch-check.ts";
import { STANDARD_MACHINERY_SIGNALS } from "./org-health/fleet-build-readings.ts"; // a11ign#5100: the signals a `Health-signals:` line may name
import { readTicketContext, type TicketContext } from "./ticket-mode/pr-open-ticket.ts";
import { TICKET_ENV } from "./ticket-mode/worktree-command.ts";
import {
  EXIT_NOTHING_SENT, acceptanceStep, defaultGit, draftRefusal, flagAfter, localDiffReading,
  loginThrough, messageOf, mutationVerdict, readPrHead, runForReal, verifyStampStep,
} from "./pr-open-m1.ts";
import {
  MACHINERY_PATHS, acceptanceFileStep, headTreeRefusal, ownerOfPr, ownerOfTree,
  unstampableRefusal,
} from "./pr-open-m2.ts";
import { beforeBodyCheck, invocationOf, sendToGitHub, treeWhere, writeErr } from "./pr-open-m3.ts";
import type { HeadRefusalDeps, OpenPull, OwnerSendDeps } from "./pr-open-m3.ts";
export { EXIT_LANDED_THEN_FAILED, EXIT_QUEUED, PR_OPEN_ENV, checkRegion, defaultGh, otherRepositoryOf, readQueuedEntry, sendToGitHub } from "./pr-open-m3.ts";
export type { OpenPull } from "./pr-open-m3.ts";
export { MACHINERY_PATHS, headTreeRefusal, labelAfterCreate, ownerOfPr, rowOwnerLabel, unstampableRefusal } from "./pr-open-m2.ts";
export { EXIT_NOTHING_SENT, acceptanceEnv, armAfterCreate, bodyFromArgs, checkBody, ciPendingLine, diffBaseOf, draftRefusal, localDiffReading, loginThrough, originRepoOf, sendFailureLine } from "./pr-open-m1.ts";

export { REGION_EXEMPT, outsideRegionDeclarations, standingAgainstRegion } from "./pr-open-region.ts";

export const EXIT_USAGE = 2;

const MUTATE_COMMAND = /^p?npm run mutate(?:\s|$)/;

const writeOut = (line: string) => { process.stdout.write(line); };

/** What `execFileSync` let a program print before it cut it off (1 MiB), which every read here has been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;
/** The code host's program for a read whose stderr went through to this process's own, as `execFileSync` let it (A11-160: the process is the code host's). */
const readerRun = (): RowsRun => rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER });
/** The same for a read whose stderr was piped (`stdio` named): it is kept to the failure. */
const quietRun = (): RowsRun => rows().runnerWith({ maxBuffer: EXEC_FILE_BUFFER, echo: false });
/**
 * PR N's head, over REST (`gh api`, the core pool) rather than `gh pr view --json` (GraphQL, the pool that runs out).
 * @returns
 */
const defaultPrHead = (repo: string, number: string): { ref: string; oid: string; } | null => rows().pullHeadForOpening({ repo, number, run: readerRun() });
/**
 * Row N's body, over REST like `defaultPrHead` (the core pool, not the GraphQL one that runs out), as the caller. It is
 * a sibling of `run` and not a use of it: `run` is `stdio: "inherit"` and returns nothing, so it cannot hand a body back.
 * #2617: from `repo` when the body's `Closes` named one, else the default tracker.
 * @param number the number value
 * @param [repo]
 * @returns
 */
const defaultRowBody = (number: number, repo: string = REPO): string => rows().rowBodyForOpening({ repo, number, run: readerRun() });
/**
 * #3639: a row's labels over REST like `defaultRowBody`. `repo` is always qualified by `rowOwnerLabel`'s caller.
 * @param number @param {string} repo
 * @returns
 */
const defaultRowLabels = (number: number, repo: string): string[] => rows().restLabelNamesOf({ repo, number, run: readerRun() });
/** #3215: the stamp of the tree `pr-open` runs from, read against the body being sent. @param {string} body */
const defaultVerifyStamp = (body: string) => readVerifyStamp({ dir: defaultGit(["rev-parse", "--show-toplevel"]), body });

/**
 * agent-org#753: the commit `repo` holds `branch` at, over REST like `defaultRowBody`; null when the repository answers 404 (it holds no such
 * branch), a throw for any other failure -- which `otherRepositoryHeadRefusal` refuses on rather than read as absent.
 * @param repo @param {string} branch
 * @returns
 */
const defaultBranchHead = (repo: string, branch: string): string | null => rows().branchHeadForOpening({ repo, branch, run: quietRun() });

/** The login `gh` will author the pull request as -- `gh pr create` runs under the same account (or App) and `GH_CONFIG_DIR`. */
const defaultLogin = () => loginThrough((args) => quietRun()(args), process.env.ATOMAUT_GH_ROLE);

const MACHINERY_EXEMPT = /\.test\.[cm]?[jt]sx?$|\.md$|^docs\/|^\.acceptance\/|^\.changeset\//;

/** @returns the files of a diff that are machinery */
export const machineryFilesIn = (files: readonly string[]): string[] => files.filter((file) => !MACHINERY_EXEMPT.test(file) && MACHINERY_PATHS.some((path) => path.test(file)));

const MACHINERY_MAX_SIGNALS = 3;
const FLAG_LINE = /^[ \t]*Flag:[ \t]*(.*)$/m;
const SIGNALS_LINE = /^[ \t]*Health-signals:[ \t]*(.*)$/m;
const REVERT_LINE = /^[ \t]*Revert:[ \t]*(.*)$/m;
const NONE_WITH_REASON = /^none[ \t]*(?:—|--)[ \t]*\S.*$/;

/**
 * THE CLI'S SEAMS, WIRED FOR WHAT RUNS IT. A row's checks read GitHub. A ticket-mode run (`ATOMAUT_TICKET`, which the pool sets for every worker)
 * reads its ticket from the tracker first, and its checks read no row, claim or session: they are `ticket-mode/pr-open-ticket.ts`'s (A11-74).
 * An unreadable ticket refuses the create before anything is sent, as an unreadable row does.
 * @returns the header's exit code
 */
export async function runFromCli(env: NodeJS.ProcessEnv): Promise<number> {
  if (!env[TICKET_ENV.key]) {
    if (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT) {
      process.stderr.write("pr-open: REFUSED -- this is a ticket-only host: it has no project, so there is no row, tracker or code repository for a pull request opened outside a ticket run. "
        + "Open it from the ticket's run, where the board sets ATOMAUT_TICKET. Nothing was sent to GitHub.\n");
      return EXIT_USAGE;
    }
    return main(undefined, { rowBody: defaultRowBody, verifyStamp: defaultVerifyStamp,
      claimedRows: (prRepo) => lookupClaimedRowsOfTrackers(trackerReposFor(prRepo)), branchHead: defaultBranchHead,
      rowLabels: defaultRowLabels, openPulls: (repo) => openPullsOf(repo, ghRead), labelExists: defaultLabelExists, write: writeAcceptanceFile });
  }
  let ticket: TicketContext;
  try {
    ticket = await readTicketContext(env, { git: defaultGit });
  } catch (error) {
    process.stderr.write(`pr-open: REFUSED -- the ticket could not be read (${messageOf(error).split("\n")[0]}), so the pull request cannot be checked against it. `
      + "Nothing was sent to GitHub (A11-74).\n");
    return EXIT_NOTHING_SENT;
  }
  // ADR 0044's `.acceptance/` file is a rule of the project whose CI reads it. A host with no project (`isTicketOnlyHost`) has no such CI, so its workers are not asked for one.
  const write = HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? undefined : writeAcceptanceFile;
  return main(undefined, { ticket, verifyStamp: defaultVerifyStamp, branchHead: defaultBranchHead, write });
}

/**
 * The CLI, returning the header's exit code, with every spawn injectable so the path that matters most, a
 * write that landed and a step after it that failed, is driven end to end (#1479).
 * @param [argv]
 * @param [deps]
 * @param deps.run the function
 * @param deps.git the function
 * @param deps.prHead the function
 * @param deps.runAcceptance the function
 * @param deps.runMutation the function
 * @param deps.owner the function
 * @param deps.rowBody the function
 * @param deps.rootFiles the Set
 * @param deps.rowLabels the function
 * @param deps.labelExists the function
 * @param deps.claimedRows the function
 * @param deps.code the readonly list of object with `key`, `repo`
 * @param deps.login the function
 * @param deps.lanes the object with `lanes` or literal
 * @param deps.verifyStamp the function
 * @param deps.write the function
 * @param deps.readFile the function
 * @param deps.branchHead the function
 * @param deps.openPulls the function
 * @param deps.ticket the TicketContext
 * @param deps.out the function
 * @param deps.err the function
 * @returns
 */
export function main(argv: string[] = process.argv.slice(2),
  { run, git, prHead, runAcceptance, runMutation = runForReal, owner, rowBody, rowLabels, labelExists, rootFiles, code, login, lanes,
    claimedRows, verifyStamp, write, readFile, branchHead, openPulls, ticket, out = writeOut, err = writeErr }: {
          run?: (args: string[]) => void; git?: (args: string[]) => string;
          prHead?: (repo: string, number: string) => { ref: string; oid: string; } | null;
          runAcceptance?: (command: string) => number; runMutation?: (command: string) => number;
          owner?: () => string | null; rowBody?: (number: number, repo?: string) => string; rootFiles?: Set<string>;
          rowLabels?: (number: number, repo: string) => string[]; labelExists?: (name: string, repo?: string) => boolean;
          claimedRows?: (prRepo: string) => ClaimedRow[] | ClaimedRows | null;
          code?: readonly { key: string; repo: string; }[]; login?: () => string; lanes?: { lanes: import("./lane-ownership.ts").Lane[]; } | null;
          verifyStamp?: (body: string) => import("./verify-stamp.ts").VerifyReading; write?: (path: string, text: string) => void;
          readFile?: (path: string) => string; branchHead?: (repo: string, branch: string) => string | null;
          openPulls?: (repo: string) => OpenPull[] | null;
          /** A ticket-mode run's facts (A11-74): its checks read the ticket, and the row's reads (`rowBody`, `claimedRows`, `rowLabels`, `openPulls`) do not run. */
          ticket?: TicketContext;
          out?: (line: string) => void; err?: (line: string) => void;
      } = {}): number {
  const invocation = invocationOf(argv, { git, rowBody, rootFiles, code, branchHead });
  if ("refusal" in invocation) {
    err(invocation.refusal);
    return EXIT_USAGE;
  }
  const { mode, body, rest, crossRepo } = invocation;
  const headRefused = headRefusals({ mode, rest, body, git, crossRepo, branchHead, prHead, login, lanes, ticket, owner });
  if (headRefused) {
    err(`${headRefused}\n`);
    return EXIT_NOTHING_SENT;
  }
  const noFile = acceptanceFileStep(body, rest, { git, write, err });
  if (noFile !== null) return noFile;
  const beforeBody = beforeBodyCheck(mode, rest, body, { ticket, git, rootFiles, rowBody, code, openPulls, claimedRows, out, err });
  if (beforeBody !== null) return beforeBody;
  const acceptance = acceptanceStep({ mode, body, rest, git, runAcceptance, readFile, rowLabels, ticket, out, err });
  if (acceptance !== null) return acceptance;
  // #3215: AFTER the body reports, which are knowable before the pull request exists and are all a DRAFT is refused for.
  const unverified = verifyStampStep(mode, rest, body, { verifyStamp, out, err });
  if (unverified !== null) return unverified;
  return ownerStampedSend({ mode, rest, body, ticket, owner, rowLabels, labelExists, run, git, runMutation, out, err });
}

/**
 * The refusals the tree and the body make before anything is sent, in the places they always ran: the head's tree
 * (#1344: BEFORE checkBody, because checkBody RUNS the Acceptance -- in this working tree, whatever --head says;
 * #2939: and a `Hand-fix:` line the ledger could not read, which it would silently not count; A11-464: the person's
 * own session opens a draft when the person asked for one, so it is not asked for a `Draft-because:` line a worker
 * is), and the machinery's (a11ign#5100: after the cheap pure refusals, so the diff is read only for a body that
 * survived them). Null when nothing refuses.
 * @param deps the invocation's mode, args and body, and the readers each refusal asks
 */
function headRefusals(deps: HeadRefusalDeps): string | null {
  const interactive = deps.ticket === undefined && (deps.owner ?? ownerOfTree)() === INTERACTIVE_SESSION;
  return headTreeRefusal(deps.mode, deps.rest, { git: deps.git, crossRepo: deps.crossRepo, branchHead: deps.branchHead }) ?? editTreeRefusal(deps.mode, deps.rest, { git: deps.git, prHead: deps.prHead })
    ?? declarationRefusal(deps.body) ?? (deps.ticket === undefined && !interactive ? draftRefusal(deps.mode, deps.rest, deps.body) : null) ?? authorshipRefusal(deps.mode, deps.rest, { git: deps.git, login: deps.login, lanes: deps.lanes })
    ?? machineryRefusal(localDiffReading(deps.rest, deps.git), deps.body);
}

/**
 * The send itself, for a body that passed every check: the mutation report (#2307: only for a body that will be SENT,
 * and never a reason not to send it), the tree's stamp -- a ticket run's owner is the run, so no tree is stamped and
 * no session is named: the create is sent with no label and no arm (A11-74) -- and the create (A11-464: the person
 * merges what their own session opens, so it is labelled and never armed).
 * @param deps the invocation's mode, args and body, the ticket if any, and the seams the send and its label ask
 */
function ownerStampedSend(deps: OwnerSendDeps): number {
  printMutationReport(deps.body, deps.runMutation, deps.out);
  const stamped = deps.ticket === undefined ? ownerOfPr({ owner: deps.owner, rowLabels: deps.rowLabels }, { mode: deps.mode, body: deps.body, rest: deps.rest, err: deps.err })() : null;
  const unstamped = deps.ticket === undefined ? unstampableRefusal(deps.mode, stamped) : null;
  if (unstamped !== null) {
    deps.err(`${unstamped}\n`);
    return EXIT_NOTHING_SENT;
  }
  return sendToGitHub(deps.mode, deps.rest, { run: deps.run, git: deps.git, err: deps.err, labelExists: deps.labelExists, owner: () => stamped, arm: deps.ticket === undefined && stamped !== INTERACTIVE_SESSION });
}

/**
 * a11ign#5100: A PULL REQUEST THAT TOUCHES THE MACHINERY IS REFUSED WITHOUT ITS FLAG, SIGNALS AND REVERT, before anything is sent. `null` is "go on": no machinery in the diff, or a whole declaration.
 * AN UNREADABLE DIFF IS `null` TOO, and not a refusal: `checkBody`'s own read of it says `UNCHECKED` loudly, and a git hiccup is not the author's to fix (the rule `localDiffReading` documents).
 * @param diff @param {string} body
 * @returns
 */
export function machineryRefusal(diff: import("./acceptance-commands/acceptance-report-and-closure.ts").DiffReading, body: string): string | null {
  if (!diff.ok) return null;
  const touched = machineryFilesIn(diff.files);
  if (touched.length === 0) return null;
  const problems = machineryDeclarationProblems(body);
  if (problems.length === 0) return null;
  return `pr-open: REFUSED -- this change touches the org's machinery (${touched.slice(0, 3).join(", ")}${touched.length > 3 ? `, and ${touched.length - 3} more` : ""}), which ships behind a flag the gate `
    + "watches for an hour and turns off if a named signal degrades (a11ign#5100). Four of the chairman's 2026-10-11 regressions were fixes green in tests and broken live. Missing:\n"
    + `${problems.map((problem) => `  - ${problem}`).join("\n")}\n`
    + "Add them to the body as lines of their own:\n  Flag: <name>\n  Health-signals: claims-refused, wakes-held\n  Revert: <turn the flag off, or revert this PR>\nNothing was sent.";
}

/**
 * a11ign#5100: THE THREE LINES A MACHINERY CHANGE NAMES. `Flag: <name>` (the key it reads in `machinery-canary.json`; `Flag: none -- <reason>` for a change that cannot be gated, such as a fix whose OLD
 * behaviour is the defect, which a reviewer may argue with as with `Closes: none`), `Health-signals:` one to three of the gate's standard signals (the ones it records, so a promise it cannot watch is
 * refused), and `Revert:` how to undo it. PURE. @returns what is wrong, one string each; empty when the declaration is whole
 */
export function machineryDeclarationProblems(body: string): string[] {
  const problems: string[] = [];
  const flag = FLAG_LINE.exec(body)?.[1].trim() ?? "";
  if (flag === "") problems.push("`Flag: <name>` is missing (or `Flag: none -- <reason>`)");
  else if (/^none\b/i.test(flag) && !NONE_WITH_REASON.test(flag)) problems.push("`Flag: none` needs its reason: `Flag: none -- <reason>`");
  const named = (SIGNALS_LINE.exec(body)?.[1] ?? "").split(",").map((signal) => signal.trim()).filter(Boolean);
  if (named.length === 0) problems.push(`\`Health-signals: <one to ${MACHINERY_MAX_SIGNALS} of the standard signals>\` is missing`);
  if (named.length > MACHINERY_MAX_SIGNALS) problems.push(`\`Health-signals:\` names ${named.length}; name the ${MACHINERY_MAX_SIGNALS} it could hurt most`);
  const foreign = named.filter((signal) => !STANDARD_MACHINERY_SIGNALS.includes(signal));
  if (foreign.length > 0) problems.push(`\`Health-signals:\` names ${foreign.map((signal) => `\`${signal}\``).join(", ")}, which the gate does not record (${STANDARD_MACHINERY_SIGNALS.join(", ")})`);
  if ((REVERT_LINE.exec(body)?.[1].trim() ?? "").length < 3) problems.push("`Revert: <how it is undone>` is missing");
  return problems;
}

/**
 * #1446: `edit N` RUNS THE BODY'S ACCEPTANCE IN THIS WORKING TREE, SO THE TREE MUST BE PR N'S HEAD.
 *
 * The edit half of #1344. `pr-open edit 1454 --body-file b.md` from a tree on another branch printed
 * `ACCEPTANCE: RAN ... -> pass` for commands run against THAT tree, then sent #1454 a body whose Acceptance never
 * ran at #1454's head (reproduced 2026-09-13 21:59Z, behind a gh shim, from a worktree at `da9858fb` against a PR
 * at `9d954d13`). `create --head` names its branch in the args; `edit` names only a PR, so its head is READ, from
 * GitHub, through the injected `prHead`.
 *
 * Refuses, naming both sides, when the selector is not a PR number, when PR N's head cannot be read, or when this
 * tree's branch or commit is not that head. The commit compared is the PR's own `head.sha`: GitHub's, not a local
 * remote-tracking ref, so a push this checkout has not fetched reads as a mismatch, never as a match.
 *
 * @param mode the string
 * @param rest `<pr-number> <gh pr edit args...>`
 * @param [deps]
 * @param deps.git the function
 * @param deps.prHead `edit` names only a PR, so its head is READ, from GitHub, through the injected `prHead`.
 * @returns the refusal, or null when the tree under test is PR N's head
 */
export function editTreeRefusal(mode: string, rest: string[], { git = defaultGit, prHead = defaultPrHead }: {
    git?: (args: string[]) => string;
    prHead?: (repo: string, number: string) => { ref: string; oid: string; } | null;
} = {}): string | null {
  if (mode !== "edit") return null;
  const nothingRan = "Nothing ran and nothing was sent (#1446).";
  const selector = rest[0] ?? "";
  if (!/^\d+$/.test(selector)) {
    return `pr-open: REFUSED -- \`edit\` takes the PR NUMBER first (got \`${selector}\`), so it can read that PR's `
      + `head and check this tree is it. ${nothingRan}`;
  }
  const repo = flagAfter(rest, "--repo") ?? REPO;
  const head = readPrHead(prHead, repo, selector);
  if (head === null) {
    return `pr-open: REFUSED -- could not read PR #${selector}'s head from ${repo}, so this tree cannot be checked `
      + `against the head its Acceptance would test. ${nothingRan}`;
  }
  const read: (args: string[]) => string | null = (args): string | null => { try { return git(args) || null; } catch { return null; } };
  const branch = read(["rev-parse", "--abbrev-ref", "HEAD"]);
  const local = read(["rev-parse", "HEAD"]);
  if (branch !== head.ref || local !== head.oid) {
    return `pr-open: REFUSED -- PR #${selector}'s head is \`${head.ref}\` at \`${head.oid}\`, but this working tree is on `
      + `${treeWhere(branch)} at \`${local ?? "(unreadable)"}\`. The Acceptance runs in this tree, so it would report a pass for a `
      + `head it never tested. Run pr-open from a worktree on \`${head.ref}\` at that commit. ${nothingRan}`;
  }
  return null;
}

/**
 * #3254, #1756 RULING ITEM 7: A REVIEW-ONLY LANE'S OWNER DOES NOT OPEN A PULL REQUEST INTO IT -- refused before
 * anything runs or is sent, the cheap early half of `arm-pr`'s refusal (which is the one a bare `gh pr create` cannot
 * walk around: `arm-pr` runs in CI on the PR's own event, and this wrapper is only the door the org's sessions use).
 *
 * THE LOGIN IS ASKED ONLY WHEN THE DIFF TOUCHES A REVIEW-ONLY LANE, so an ordinary PR costs no call. A diff or a login
 * that cannot be read refuses, for `headTreeRefusal`'s reason: the pass this would otherwise print is for a PR nobody
 * checked. `edit` never refuses: it opens nothing, and `arm-pr` reads the PR's own author and files.
 *
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param [deps]
 * @param deps.git the function
 * @param deps.login the function
 * @param deps.lanes the object with `lanes` or literal
 * @returns
 */
export function authorshipRefusal(mode: string, rest: string[], { git = defaultGit, login = defaultLogin, lanes = loadLanes() }: { git?: (args: string[]) => string; login?: () => string; lanes?: { lanes: import("./lane-ownership.ts").Lane[]; } | null; } = {}): string | null {
  if (mode !== "create") return null;
  const diff = localDiffReading(rest, git);
  if (!diff.ok) return `pr-open: REFUSED -- could not read the diff to check lane authorship (#3254): ${diff.why}. Nothing was sent.`;
  if (reviewOnlyPathsIn(diff.files, lanes).length === 0) return null;
  let author;
  try {
    author = login();
  } catch (error) {
    return `pr-open: REFUSED -- this diff touches a review-only lane and \`gh api user\` (and the GraphQL \`viewer\` read after it) could not say who is opening it: ${messageOf(error).split("\n")[0]}. Nothing was sent (#3254).`;
  }
  const refusal = laneAuthorshipRefusal({ author, files: diff.files, lanes });
  return refusal === null ? null : `pr-open: REFUSED -- ${refusal} Nothing was sent.`;
}

/**
 * #2307's mutation report, printed for a body that will be SENT. Its own function only to keep `main` under the
 * complexity ceiling the #2939 declaration check pushed it past.
 * @param body @param {(command: string) => number} runMutation @param {(line: string) => void} out
 */
function printMutationReport(body: string, runMutation: (command: string) => number, out: (line: string) => void) {
  for (const line of mutationReport(body, runMutation).lines) out(`${line}\n`);
}

/**
 * #2307: RUN THE `Mutation:` COMMAND THE AUTHOR DECLARED, AND WARN WHEN THE GUARD DOES NOT BITE. Part b of `ceo`'s
 * 2026-09-24 ruling on #2305, after 11 of 46 first-review refusals were tests that pass without testing their claim.
 *
 * WARNING, NEVER REFUSAL -- the ruling, and the reason is `mutation-check.mjs`'s own stated limit: it sees a
 * nonzero exit and not WHY, so a refusal on its reading would be wrong often enough to teach authors to
 * `gh pr create` around this wrapper. `ok` is therefore not a field here.
 *
 * WHY THE CI JOB STILL DOES NOT RUN IT. `acceptance-commands.ts` scopes itself to `Acceptance:` because a
 * mutation edits a real file and a shared runner must not; here the file is the AUTHOR's, in the author's
 * tree, so that objection does not apply.
 *
 * ONLY `pnpm run mutate` LINES RUN. The template calls `Mutation:` a RECORD, so most of what sits under it is
 * prose, and the section reader hands back every line as a "command". Nothing else in that section is gated
 * the way `Acceptance:` is, so nothing else in it is executed. The author names the mutation, as `reviewer.md`
 * already asks the reviewer to; no mutant is generated here.
 * @returns
 */
export function mutationReport(body: string, run: (command: string) => number): { lines: string[]; warned: boolean; } {
  const section = extractMutationSection(body);
  if (section.kind !== "commands") return { lines: [], warned: false };
  const verdicts = section.commands.filter((command) => MUTATE_COMMAND.test(command))
    .map((command) => mutationVerdict(command, run(command)));
  return { lines: verdicts.map((v) => v.line), warned: verdicts.some((v) => v.warned) };
}

/**
 * #3639: whether THIS repository has the label, over REST. A 404 is "no"; anything else THROWS, because "could not ask" and
 * "absent" are different states and creating a label on the strength of the second would hide an auth or network fault.
 * @returns
 */
function defaultLabelExists(name: string, repo?: string): boolean {
  return rows().labelExistsForOpening({ name, repo, run: quietRun() });
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  // #1352: IN THE ENTRY BLOCK, NOT IN `main`, because the tests call `main` directly -- in CI's plain clone a refusal
  // inside it would refuse them. From the primary checkout or a plain clone: refuse before anything, nothing sent.
  if (launchGate(`pr-open ${process.argv[2] ?? ""}`.trim())) {
    process.exitCode = EXIT_NOTHING_SENT;
  } else {
    runFromCli(process.env).then((code) => { process.exitCode = code; });
  }
}
