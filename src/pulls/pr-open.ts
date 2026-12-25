#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check a PR body's Acceptance/Closes with the tree's own parser before gh pr create/edit sends it
/**
 * Every check that reads GitHub or a ticket is wired in the entry block or in `runFromCli`, never in `main`, so the tests that call `main` directly reach no GitHub.
 */
import { EXIT_NOTHING_SENT, EXIT_USAGE } from "../pr-open/exit-codes.ts";
import { defaultRowBody, defaultRowLabels, defaultVerifyStamp, defaultGit, defaultBranchHead, localDiffReading, diffBaseOf, defaultLabelExists } from "../pr-open/git-and-row-reads.ts";
import { machineryRefusal } from "../pr-open/machinery-declaration.ts";
import { regionStep, claimedRowStep } from "../pr-open/region-and-claim-checks.ts";
import { draftRefusal, editTreeRefusal, authorshipRefusal, otherRepositoryOf, headTreeRefusal, unstampableRefusal } from "../pr-open/tree-and-author-refusals.ts";
import { ownerOfTree, ownerOfPr } from "../pr-open/pr-owner.ts";
import { sendToGitHub, writeError } from "../pr-open/create-send-and-labels.ts";
import { runForReal, checkBody, verifyStampStep } from "../pr-open/body-check-and-verify-stamp.ts";
import { acceptanceFileStep } from "../pr-open/acceptance-file-step.ts";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { extractMutationSection } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { writeAcceptanceFile } from "../specs/acceptance-file.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { launchGate } from "../board/board-snapshot-scope.ts";
import { INTERACTIVE_SESSION } from "../worktree/worktree-owner.ts";
import { declarationRefusal } from "../failures/hand-fix-ledger.ts";
import { openPullsOf } from "../ticket-port/open-pulls.ts";
import { gh as ghRead } from "../board/board-data.ts";
import { lookupClaimedRowsOfTrackers, trackerReposFor } from "../closes-mismatch-check.ts";
import type { ClaimedRow, ClaimedRows } from "../closes-mismatch-check.ts";
import { readTicketContext, ticketBodyReports, ticketChecks } from "../ticket-mode/pull-opening/pr-open-ticket.ts";
import type { TicketContext } from "../ticket-mode/pull-opening/pr-open-ticket.ts";
import { TICKET_ENV } from "../ticket-mode/worktree-command.ts";
import { withAfterMergePart } from "../ticket-mode/after-merge/body-part.ts";
import { messageOf, flagAfter, bodyFromArguments, usage } from "../pr-open/invocation-arguments.ts";
import type { OpenPull } from "../pr-open/region-and-claim-checks.types.ts";
export { REGION_EXEMPT, outsideRegionDeclarations, standingAgainstRegion } from "./pr-open-region.ts";
export { EXIT_NOTHING_SENT, EXIT_USAGE, EXIT_LANDED_THEN_FAILED, EXIT_QUEUED } from "../pr-open/exit-codes.ts";
export { loginThrough, localDiffReading, diffBaseOf } from "../pr-open/git-and-row-reads.ts";
export { MACHINERY_PATHS, machineryFilesIn, machineryRefusal, machineryDeclarationProblems } from "../pr-open/machinery-declaration.ts";
export { checkRegion, originRepositoryOf } from "../pr-open/region-and-claim-checks.ts";
export { draftRefusal, editTreeRefusal, authorshipRefusal, otherRepositoryOf, headTreeRefusal, unstampableRefusal } from "../pr-open/tree-and-author-refusals.ts";
export { ownerOfPr, rowOwnerLabel } from "../pr-open/pr-owner.ts";
export { PR_OPEN_ENV, defaultGh, sendToGitHub, armAfterCreate, ciPendingLine, labelAfterCreate, sendFailureLine, readQueuedEntry } from "../pr-open/create-send-and-labels.ts";
export { checkBody, acceptanceEnvironment } from "../pr-open/body-check-and-verify-stamp.ts";
export { bodyFromArguments } from "../pr-open/invocation-arguments.ts";
export type { OpenPull } from "../pr-open/region-and-claim-checks.types.ts";




const MUTATE_COMMAND = /^p?npm run mutate(?:\s|$)/;

const writeOut = (line: string) => {
  process.stdout.write(line);
};

/**
 * THE CLI'S SEAMS, WIRED FOR WHAT RUNS IT. A row's checks read GitHub. A ticket-mode run (`ATOMAUT_TICKET`, which the pool sets for every worker)
 * reads its ticket from the tracker first, and its checks read no row, claim or session: they are `ticket-mode/pull-opening/pr-open-ticket.ts`'s (A11-74).
 * An unreadable ticket refuses the create before anything is sent, as an unreadable row does.
 * It checks only the bodies that `gh pr create` and `gh pr edit` send from a script: a body typed into the web UI is not checked.
 * A host with no project has no CI that reads an acceptance file, so its workers are not asked for one.
 * @param env the process environment; the ticket variable in it selects ticket mode
 * @returns the exit code (see the `EXIT_` constants)
 */
export async function runFromCli(env: NodeJS.ProcessEnv): Promise<number> {
  if (!env[TICKET_ENV.key]) return runRowFromCli();
  const ticket = await readTicketOrRefuse(env);
  if (typeof ticket === "number") return ticket;
  const write = HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? undefined : writeAcceptanceFile;
  return main(undefined, { ticket, verifyStamp: defaultVerifyStamp, branchHead: defaultBranchHead, write });
}

/**
 * The CLI for a run that is not a ticket's: a row's checks, read from GitHub, or the refusal of a ticket-only host, which has no row to read.
 */
function runRowFromCli(): number {
  if (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT) {
    process.stderr.write("pr-open: REFUSED -- this is a ticket-only host: it has no project, so there is no row, tracker or code repository for a pull request opened outside a ticket run. "
      + "Open it from the ticket's run, where the board sets ATOMAUT_TICKET. Nothing was sent to GitHub.\n");
    return EXIT_USAGE;
  }
  return main(undefined, { rowBody: defaultRowBody, verifyStamp: defaultVerifyStamp,
    claimedRows: (prRepo) => lookupClaimedRowsOfTrackers(trackerReposFor(prRepo)), branchHead: defaultBranchHead,
    rowLabels: defaultRowLabels, openPulls: (repo) => openPullsOf(repo, ghRead), labelExists: defaultLabelExists, write: writeAcceptanceFile });
}

/**
 * The ticket the run is checked against, or the exit code of the refusal printed when it cannot be read.
 * @param env the process environment, which names the ticket
 */
async function readTicketOrRefuse(env: NodeJS.ProcessEnv): Promise<TicketContext | number> {
  try {
    return await readTicketContext(env, { git: defaultGit });
  } catch (error) {
    process.stderr.write(`pr-open: REFUSED -- the ticket could not be read (${messageOf(error).split("\n")[0]}), so the pull request cannot be checked against it. `
      + "Nothing was sent to GitHub (A11-74).\n");
    return EXIT_NOTHING_SENT;
  }
}

/**
 * The CLI, returning the exit code, with every spawn injectable so the path that matters most, a
 * write that landed and a step after it that failed, is driven end to end (#1479).
 * It returns 0 when the body passed and `gh pr` ran, with a ready create armed. The launch gate is not here, because a refusal in `main` would refuse the tests that call it in CI's plain clone.
 * @param argv the arguments after the script: `create` or `edit`, then the `gh pr` arguments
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
 * @param deps.ticket a ticket-mode run's facts: its checks read the ticket, and the row's reads (rowBody, claimedRows, rowLabels, openPulls) do not run
 * @param deps.out the function
 * @param deps.err the function
 */
export function main(argv: string[] = process.argv.slice(2), deps: MainSeams = {}): number {
  const invocation = invocationOf(argv, deps);
  const seams = withDefaults(deps);
  if ("refusal" in invocation) {
    seams.err(invocation.refusal);
    return EXIT_USAGE;
  }
  return sendNamed(invocation, seams);
}

/**
 * The invocation with its After-merge lines named, checked and sent; an After-merge line that cannot be named refuses it before any check.
 * @param given the invocation as given
 * @param seams the seams `main` runs with
 */
function sendNamed(given: Invocation, seams: Seams): number {
  const named = namingAfterMerge(given, seams.ticket);
  if ("refusal" in named) {
    seams.err(`${named.refusal}\n`);
    return EXIT_NOTHING_SENT;
  }
  return checksBeforeSend({ named, given }, seams) ?? ownerStampedSend(named, seams);
}

/**
 * The invocation with every After-merge line of a ticket run's ticket named in its body (HEY-343), before any check, so each reads the body that is sent. A changed body is sent as `--body`, and the
 * worker's file is not rewritten; an unchanged one leaves the args as they were.
 * The verify stamp alone is read against the body as given: it holds the hash of the body the worker verified, and the part added here is in no file the worker could verify.
 * @param invocation the invocation as given
 * @param ticket the ticket run's context, absent outside one
 */
function namingAfterMerge<T extends { body: string; rest: string[] }>(invocation: T, ticket: TicketContext | undefined): T | { refusal: string } {
  if (ticket?.afterMerge === undefined) return invocation;
  const sent = withAfterMergePart(invocation.body, ticket.afterMerge, ticket.keywords);
  if ("refusal" in sent) return sent;
  if (sent.body === invocation.body) return invocation;
  const isBodyFlag = (arg: string | undefined) => arg === "--body" || arg === "--body-file";
  const kept = invocation.rest.filter((arg, at) => !isBodyFlag(arg) && !isBodyFlag(invocation.rest[at - 1]));
  return { ...invocation, body: sent.body, rest: [...kept, "--body", sent.body] };
}

/** The seams `main` takes: the readers and writers a test injects, and the output lines. */
type MainSeams = {
          run?: (args: string[]) => void; git?: (args: string[]) => string;
          prHead?: (repo: string, number: string) => { ref: string; oid: string; } | null;
          runAcceptance?: (command: string) => number; runMutation?: (command: string) => number;
          owner?: () => string | null; rowBody?: (number: number, repo?: string) => string; rootFiles?: Set<string>;
          rowLabels?: (number: number, repo: string) => string[]; labelExists?: (name: string, repo?: string) => boolean;
          claimedRows?: (prRepo: string) => ClaimedRow[] | ClaimedRows | null;
          code?: readonly { key: string; repo: string; }[]; login?: () => string; lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null;
          verifyStamp?: (body: string) => import("../specs/verify-stamp.ts").VerifyReading; write?: (path: string, text: string) => void;
          readFile?: (path: string) => string; branchHead?: (repo: string, branch: string) => string | null;
          openPulls?: (repo: string) => OpenPull[] | null;
          ticket?: TicketContext;
          out?: (line: string) => void; err?: (line: string) => void;
};

/** The seams of a run, with the output defaults that `main` applies when a caller names none. */
type Seams = MainSeams & { out: (line: string) => void; err: (line: string) => void; runMutation: (command: string) => number; };

/** The invocation `main` checks and sends: its mode, body, args, and the repository it opens in when that is not this tree's. */
type Invocation = { mode: string; body: string; rest: string[]; crossRepo: string | null; };

function withDefaults(deps: MainSeams): Seams {
  return { ...deps, out: deps.out ?? writeOut, err: deps.err ?? writeError, runMutation: deps.runMutation ?? runForReal };
}

/**
 * The checks made before anything is sent, in the order they always ran: the head's refusals, the acceptance file, the checks made before the body is read,
 * the body's own check, and the verify stamp, which is read against the body as given. `null` is "go on".
 * @param invocations the invocation that is sent, and the one `main` was given
 * @param invocations.named the invocation with its After-merge lines named
 * @param invocations.given the invocation as given
 * @param seams the seams `main` runs with
 */
function checksBeforeSend({ named, given }: { named: Invocation; given: Invocation }, seams: Seams): number | null {
  return headStep(named, seams) ?? checksBeforeBody(named, seams) ?? acceptanceStep({ ...named, ...seams })
    ?? verifyStampStep({ ...given, ...seams });
}

/**
 * The refusals the tree and the body make before the acceptance file is looked at, printed and returned as the exit code.
 * @param invocation the mode, body and args `main` was given
 * @param seams the seams `main` runs with
 */
function headStep(invocation: Invocation, seams: Seams): number | null {
  const { mode, body, rest, crossRepo } = invocation;
  const headRefused = headRefusals({ mode, rest, body, git: seams.git, crossRepo, branchHead: seams.branchHead, prHead: seams.prHead,
    login: seams.login, lanes: seams.lanes, ticket: seams.ticket, owner: seams.owner });
  if (headRefused) {
    seams.err(`${headRefused}\n`);
    return EXIT_NOTHING_SENT;
  }
  return null;
}

/**
 * The acceptance file step, then the checks made before the body is read, each returning its exit code when it refuses.
 * @param invocation the mode, body and args `main` was given
 * @param seams the seams `main` runs with
 */
function checksBeforeBody(invocation: Invocation, seams: Seams): number | null {
  const { mode, body, rest } = invocation;
  const noFile = acceptanceFileStep(body, rest, { git: seams.git, write: seams.write, err: seams.err });
  if (noFile !== null) return noFile;
  return beforeBodyCheck({ mode, rest, body, ticket: seams.ticket, git: seams.git, rootFiles: seams.rootFiles, rowBody: seams.rowBody,
    code: seams.code, openPulls: seams.openPulls, claimedRows: seams.claimedRows, out: seams.out, err: seams.err });
}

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
function invocationOf(argv: string[], deps: InvocationDeps): { mode: string; body: string; rest: string[]; crossRepo: string | null; } | { refusal: string; } {
  const [mode, ...given] = argv;
  if (mode !== "create" && mode !== "edit") return { refusal: usage() };
  const body = bodyFromArguments(given);
  if (body === null) return { refusal: `pr-open ${mode}: --body or --body-file is required -- this wrapper checks the body before gh sends it, and cannot check a body it was never given. Use \`gh pr ${mode}\` directly, unguarded, for an interactive editor session.\n` };
  const crossRepo = otherRepositoryOf({ mode, rest: given, body, ...deps });
  return { mode, body, crossRepo, rest: crossRepo !== null && flagAfter(given, "--repo") === null ? [...given, "--repo", crossRepo] : given };
}

/** The refusals' seams: the invocation's mode, args and body, and the readers each refusal asks. */
type HeadRefusalDeps = {
  mode: string; rest: string[]; body: string; git?: (args: string[]) => string; crossRepo: string | null;
  branchHead?: (repo: string, branch: string) => string | null; prHead?: (repo: string, number: string) => { ref: string; oid: string; } | null;
  login?: () => string; lanes?: { lanes: import("../ownership/lane-ownership.types.ts").Lane[]; } | null; ticket?: TicketContext; owner?: () => string | null;
};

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

/** The body check's seams: the invocation's mode, args and body, the acceptance runner, and the readers the reports ask. */
type AcceptanceStepDeps = {
  mode: string; body: string; rest: string[]; git?: (args: string[]) => string; runAcceptance?: (command: string) => number;
  readFile?: (path: string) => string; rowLabels?: (number: number, repo: string) => string[]; ticket?: TicketContext; out: (line: string) => void; err: (line: string) => void;
};

/**
 * The body's own check: `checkBody` runs the Acceptance in this working tree, its lines are printed, and a body that
 * would fail CI's acceptance job is refused with nothing sent. #4123: a bare `#N` is the tracker's, as in `rowsNamed`.
 * @param deps the invocation's mode, args and body, the acceptance runner, and the readers the reports ask
 */
function acceptanceStep(deps: AcceptanceStepDeps): number | null {
  const { body, rowLabels } = deps;
  const result = checkBody(body, { run: deps.runAcceptance, diff: localDiffReading(deps.rest, deps.git), readFile: deps.readFile,
    rowLabels: rowLabels && ((row) => rowLabels(row.number, row.repo ?? REPO)),
    reports: deps.ticket === undefined ? undefined : ticketBodyReports(deps.ticket.key, { prReview: deps.ticket.prReview, keywords: deps.ticket.keywords, acceptance: HOME_CHECKOUT !== TICKET_ONLY_CHECKOUT }) });
  for (const line of result.lines) deps.out(`${line}\n`);
  if (!result.ok) {
    deps.err(`pr-open: REFUSED -- this body would fail CI's own acceptance job; fix it before gh pr ${deps.mode} runs (nothing was sent to GitHub).\n`);
    return EXIT_NOTHING_SENT;
  }
  return null;
}

/**
 * The send itself, for a body that passed every check: the mutation report (#2307: only for a body that will be SENT,
 * and never a reason not to send it), the tree's stamp -- a ticket run's owner is the run, so no tree is stamped and
 * no session is named: the create is sent with no label and no arm (A11-74) -- and the create (A11-464: the person
 * merges what their own session opens, so it is labelled and never armed).
 * @param invocation the invocation's mode, args and body
 * @param seams the ticket if any, and the seams the send and its label ask
 */
function ownerStampedSend(invocation: Invocation, seams: Seams): number {
  const { mode, body, rest } = invocation;
  printMutationReport(body, seams.runMutation, seams.out);
  const stamped = seams.ticket === undefined ? ownerOfPr({ owner: seams.owner, rowLabels: seams.rowLabels }, { mode, body, rest, err: seams.err })() : null;
  const unstamped = seams.ticket === undefined ? unstampableRefusal(mode, stamped) : null;
  if (unstamped !== null) {
    seams.err(`${unstamped}\n`);
    return EXIT_NOTHING_SENT;
  }
  return sendToGitHub(mode, rest, { run: seams.run, git: seams.git, err: seams.err, labelExists: seams.labelExists, owner: () => stamped, arm: seams.ticket === undefined && stamped !== INTERACTIVE_SESSION });
}

/**
 * The checks made before the body is read, in the places they always ran: a row's Region and claim (#2417, agent-org#744), or a ticket run's owner,
 * draft policy, Region and changeset (A11-74). A refusal is printed and its exit code returned; a passing check prints its note. `null` is "go on".
 * @param step what is being opened, and the seams the checks read
 * @param step.mode the operation, `create` or `edit`
 * @param step.rest the caller's arguments
 * @param step.body the row body, or the ticket run's, the checks read
 * @param step.ticket the ticket-mode run's facts, or undefined for a row
 * @param step.git runs one git command
 * @param step.rootFiles the repository's root files, when a test injects them
 * @param step.rowBody reads a row's body from GitHub
 * @param step.code the project's code repositories
 * @param step.openPulls lists a repository's open pull requests
 * @param step.claimedRows reads the rows claimed on a pull request's branch
 * @param step.out prints a note
 * @param step.err prints a refusal
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
function beforeBodyCheck({ mode, rest, body, ticket, git, rootFiles, rowBody, code, openPulls, claimedRows, out, err }: {
    mode: string; rest: string[]; body: string;
    ticket?: TicketContext; git?: (args: string[]) => string; rootFiles?: Set<string>; rowBody?: (number: number, repo?: string) => string;
    code?: readonly { key: string; repo: string; }[]; openPulls?: (repo: string) => OpenPull[] | null; claimedRows?: (prRepo: string) => ClaimedRow[] | ClaimedRows | null;
    out: (line: string) => void; err: (line: string) => void;
}): number | null {
  if (ticket !== undefined) return ticketBodyCheck({ mode, rest, body, ticket, git, rootFiles, out, err });
  return regionStep(body, rest, { git, rowBody, rootFiles, code, openPulls: mode === "create" ? openPulls : undefined, out, err })
    ?? claimedRowStep(body, rest, { git, code, claimedRows, out, err });
}

function ticketBodyCheck(deps: { mode: string; rest: string[]; body: string; ticket: TicketContext; git?: (args: string[]) => string; rootFiles?: Set<string>; out: (line: string) => void; err: (line: string) => void; }): number | null {
  const { mode, rest, body, ticket, git, rootFiles, out, err } = deps;
  const checked = ticketChecks(mode, rest, { body, ticket, git: git ?? defaultGit, base: diffBaseOf(rest, git ?? defaultGit),
    diff: localDiffReading(rest, git), rootFiles });
  for (const note of checked.notes) out(`${note}\n`);
  if (checked.refusal !== null) {
    err(`${checked.refusal}\n`);
    return EXIT_NOTHING_SENT;
  }
  return null;
}

/**
 * #2307's mutation report, printed for a body that will be SENT. Its own function only to keep `main` under the
 * complexity ceiling the #2939 declaration check pushed it past.
 * @param body the pull request body
 * @param runMutation runs one `Mutation:` command and returns its exit code
 * @param out prints one line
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
 * @param body the pull request body
 * @param run runs one command and returns its exit code
 */
export function mutationReport(body: string, run: (command: string) => number): { lines: string[]; warned: boolean; } {
  const section = extractMutationSection(body);
  if (section.kind !== "commands") return { lines: [], warned: false };
  const verdicts = section.commands.filter((command) => MUTATE_COMMAND.test(command))
    .map((command) => mutationVerdict(command, run(command)));
  return { lines: verdicts.map((v) => v.line), warned: verdicts.some((v) => v.warned) };
}

/**
 * #2307: what `packages/guards/src/mutation-check.mjs` means by each exit code, said as the line an author reads
 * beside the Acceptance result. Only `0` is not a warning -- and even that one says what it cannot know, because
 * the tool "observes a nonzero exit, not WHY": a mutation that broke the build reports the same red.
 * @param command the `pnpm run mutate` line the author declared
 * @param code the exit code `mutate` returned
 */
function mutationVerdict(command: string, code: number): { line: string; warned: boolean; } {
  const named = `\`${command}\``;
  if (code === 0) {
    return { warned: false, line: `MUTATION: ${named} -> the guard bites (exit 0). That means the suite went red, `
      + "not that it went red for the reason you mutated: read its output above." };
  }
  return { warned: true, line: `MUTATION: WARNING -- ${named} -> ${guardExitMeaning(code)} Nothing is refused (ceo, #2305).` };
}

function guardExitMeaning(code: number): string {
  return {
    1: "THE GUARD DID NOT BITE (exit 1): the code was broken and the test still passed. Suspect the guard "
      + "before the code.",
    2: "mutate refused before mutating (exit 2), so this says nothing either way about the guard.",
    3: "THE RESTORE FAILED (exit 3): the file on disk is not what it was. Restore it by hand before "
      + "pushing anything.",
  }[code] ?? `exit ${code} is not one of mutate's four codes, so nothing was learned about the guard.`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  if (launchGate(`pr-open ${process.argv[2] ?? ""}`.trim())) {
    process.exitCode = EXIT_NOTHING_SENT;
  } else {
    runFromCli(process.env).then((code) => {
      process.exitCode = code;
    });
  }
}
