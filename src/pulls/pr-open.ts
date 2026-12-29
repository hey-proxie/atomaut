// @ts-check
/**
 * Every check that reads GitHub or a ticket is wired in the entry block or in `runFromCli`, never in `main`, so the tests that call `main` directly reach no GitHub.
 */
import type { BodyReport } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { CI_BODY_REPORTS } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { extractMutationSection } from "../acceptance-commands/acceptance-report-and-closure/mutation-measured-and-first-flow-records.ts";
import { gh as ghRead } from "../board/board-data.ts";
import { lookupClaimedRowsOfTrackers, trackerReposFor } from "../closes-mismatch-check-program.ts";
import { acceptanceFileStep } from "../pr-open/acceptance-file-step.ts";
import { checkBody, runForReal, verifyStampStep } from "../pr-open/body-check-and-verify-stamp.ts";
import { sendToGitHub, writeError } from "../pr-open/create-send-and-labels.ts";
import { editRepository } from "../pr-open/edit-repository.ts";
import { EXIT_NOTHING_SENT, EXIT_USAGE } from "../pr-open/exit-codes.ts";
import { defaultBranchHead, defaultBranchPulls, defaultGit, defaultLabelExists, defaultPullState, defaultRowBody, defaultRowLabels, defaultVerifyStamp, diffBaseOf, localDiffReading } from "../pr-open/git-and-row-reads.ts";
import { bodyFromArguments, flagAfter, messageOf, usage, withBody } from "../pr-open/invocation-arguments.ts";
import { machineryRefusal } from "../pr-open/machinery-declaration.ts";
import { ownerOfPr, ownerOfTree } from "../pr-open/pr-owner.ts";
import { bareClosesStep, regionStep } from "../pr-open/region-and-claim-checks.ts";
import { remoteSlugOf } from "../pr-open/region-and-claim-checks/checkout-repository.ts";
import { claimedRowStep } from "../pr-open/region-and-claim-checks/claimed-row-step.ts";
import { editTreeRefusal, headTreeRefusal } from "../pr-open/tree-and-author-refusals.ts";
import { authorshipRefusal, draftRefusal, unstampableRefusal } from "../pr-open/tree-and-author-refusals/create-only-refusals.ts";
import { otherRepositoryOf } from "../pr-open/tree-and-author-refusals/other-repository.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { writeAcceptanceFile } from "../specs/acceptance-file.ts";
import { withAfterMergePart } from "../ticket-mode/after-merge/body-part.ts";
import { defaultHoldHost } from "../ticket-mode/pull-opening/hold-host.ts";
import { holdAlone, isHoldAlone, keepingHeldLine, sendHeld, takeHold } from "../ticket-mode/pull-opening/hold-pull.ts";
import type { Adding, HoldRun } from "../ticket-mode/pull-opening/hold-pull.types.ts";
import { readTicketContext, ticketBodyReports, ticketChecks } from "../ticket-mode/pull-opening/pr-open-ticket.ts";
import type { TicketContext } from "../ticket-mode/pull-opening/pr-open-ticket.types.ts";
import { TICKET_ENV } from "../ticket-mode/worktree-command.ts";
import { openPullsOf } from "../ticket-port/open-pulls.ts";
import { INTERACTIVE_SESSION } from "../worktree/worktree-owner-program.ts";
import type { AcceptanceStepDependencies, BeforeBodyCheckInput, BodyAndRest, CliSeams, CommandRunner, HeadRefusalDependencies, HoldCall, Invocation, InvocationDependencies, InvocationPair, LineWriter, MainOptions, MainSeams, MutationReport, MutationVerdict, PullStateReader, Refusal, Seams, Settlement, TicketBodyCheckInput } from "./pr-open.types.ts";
import { isSettledPull } from "./settled-pull.ts";
export { acceptanceEnvironment as acceptanceEnv, acceptanceEnvironment, checkBody } from "../pr-open/body-check-and-verify-stamp.ts";
export { armAfterCreate, ciPendingLine, defaultGh, PR_OPEN_ENV, sendToGitHub } from "../pr-open/create-send-and-labels.ts";
export { sendFailureLine } from "../pr-open/create-send-and-labels/send-failures.ts";
export { labelAfterCreate } from "../pr-open/create-send-and-labels/session-label.ts";
export { EXIT_LANDED_THEN_FAILED, EXIT_NOTHING_SENT, EXIT_USAGE } from "../pr-open/exit-codes.ts";
export { diffBaseOf, localDiffReading, loginThrough } from "../pr-open/git-and-row-reads.ts";
export { bodyFromArguments as bodyFromArgs, bodyFromArguments } from "../pr-open/invocation-arguments.ts";
export { MACHINERY_PATHS, machineryDeclarationProblems, machineryFilesIn, machineryRefusal } from "../pr-open/machinery-declaration.ts";
export { ownerOfPr, rowOwnerLabel } from "../pr-open/pr-owner.ts";
export { checkRegion } from "../pr-open/region-and-claim-checks.ts";
export type { OpenPull } from "../pr-open/region-and-claim-checks.types.ts";
export { originRepositoryOf as originRepoOf, originRepositoryOf } from "../pr-open/region-and-claim-checks/checkout-repository.ts";
export { editTreeRefusal, headTreeRefusal } from "../pr-open/tree-and-author-refusals.ts";
export { authorshipRefusal, draftRefusal, unstampableRefusal } from "../pr-open/tree-and-author-refusals/create-only-refusals.ts";
export { otherRepositoryOf } from "../pr-open/tree-and-author-refusals/other-repository.ts";
export { outsideRegionDeclarations, REGION_EXEMPT, standingAgainstRegion } from "./pr-open-region.ts";

const MUTATE_COMMAND = /^p?npm run mutate(?:\s|$)/;

/** The body reports that run the acceptance or read the diff, which a merged or closed pull request is not asked (HEY-543). */
const DIFF_REPORTS = new Set(["acceptance", "mutation", "first-flow"]);

const writeOut = (line: string) => {
  process.stdout.write(line);
};

/**
 * THE CLI'S SEAMS, WIRED FOR WHAT RUNS IT. A row's checks read GitHub. A ticket-mode run (`ATOMAUT_TICKET`, which the pool sets for every worker)
 * reads its ticket from the tracker first, and its checks read no row, claim or session: they are `ticket-mode/pull-opening/pr-open-ticket.ts`'s (A11-74).
 * An unreadable ticket refuses the create before anything is sent, as an unreadable row does.
 * It checks only the bodies that `gh pr create` and `gh pr edit` send from a script: a body typed into the web UI is not checked.
 * A host with no project has no CI that reads an acceptance file, so its workers are not asked for one.
 * @param environment the process environment; the ticket variable in it selects ticket mode
 * @param seams what a test gives in place of `main` and of the ticket's read
 * @param seams.run runs the checks and the send, `main` by default
 * @param seams.readTicket reads the run's ticket
 * @returns the exit code (see the `EXIT_` constants)
 */
export async function runFromCli(environment: NodeJS.ProcessEnv, { run = main, readTicket = readTicketOrRefuse }: CliSeams = {}): Promise<number> {
  const ticketKey = environment[TICKET_ENV.key];
  if (!ticketKey) return runRowFromCli(run);
  const ticket = await readTicket(environment);
  if (typeof ticket === "number") return ticket;
  const write = HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? undefined : writeAcceptanceFile;
  return run({ argv: process.argv.slice(2), dependencies: { ticket, verifyStamp: defaultVerifyStamp, branchHead: defaultBranchHead, branchPulls: defaultBranchPulls, pullState: defaultPullState, write } });
}

/**
 * The CLI for a run that is not a ticket's: a row's checks, read from GitHub, or the refusal of a ticket-only host, which has no row to read.
 * @param run what the row's checks and send are run with
 */
function runRowFromCli(run: NonNullable<CliSeams["run"]>): number {
  if (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT) {
    process.stderr.write("pr-open: REFUSED -- this is a ticket-only host: it has no project, so there is no row, tracker or code repository for a pull request opened outside a ticket run. "
      + "Open it from the ticket's run, where the board sets ATOMAUT_TICKET. Nothing was sent to GitHub.\n");
    return EXIT_USAGE;
  }
  return run({ argv: process.argv.slice(2), dependencies: { rowBody: defaultRowBody, verifyStamp: defaultVerifyStamp,
    claimedRows: (prRepository) => lookupClaimedRowsOfTrackers(trackerReposFor(prRepository)), branchHead: defaultBranchHead,
    branchPulls: defaultBranchPulls, pullState: defaultPullState, rowLabels: defaultRowLabels, openPulls: (repository) => openPullsOf(repository, ghRead), labelExists: defaultLabelExists, write: writeAcceptanceFile } });
}

/**
 * The ticket the run is checked against, or the exit code of the refusal printed when it cannot be read.
 * @param environment the process environment, which names the ticket
 */
async function readTicketOrRefuse(environment: NodeJS.ProcessEnv): Promise<TicketContext | number> {
  try {
    return await readTicketContext(environment, { git: defaultGit });
  } catch (error) {
    process.stderr.write(`pr-open: REFUSED -- the ticket could not be read (${messageOf(error).split("\n", 1)[0]}), so the pull request cannot be checked against it. `
      + "Nothing was sent to GitHub (A11-74).\n");
    return EXIT_NOTHING_SENT;
  }
}

/**
 * The CLI, returning the exit code, with every spawn injectable so the path that matters most, a
 * write that landed and a step after it that failed, is driven end to end (#1479).
 * It returns 0 when the body passed and `gh pr` ran, with a ready create armed. The launch gate is not here, because a refusal in `main` would refuse the tests that call it in CI's plain clone.
 * @param options what to run with
 * @param options.argv the arguments after the script: `create` or `edit`, then the `gh pr` arguments
 * @param options.dependencies the reads and writes a test gives in place of the real ones
 */
export function main({ argv = process.argv.slice(2), dependencies = {} }: MainOptions = {}): number {
  const taken = takeHold(argv);
  const seams = withDefaults(dependencies);
  if ("refusal" in taken) {
    seams.err(`${taken.refusal}\n`);
    return EXIT_USAGE;
  }
  return taken.reason === undefined ? sendAsGiven(taken.argv, dependencies, seams) : sendHolding({ argv: taken.argv, reason: taken.reason }, dependencies, seams);
}

/** `argv` checked and sent with `seams`, read with `dependencies`, for a call that holds nothing. */
function sendAsGiven(argv: string[], dependencies: MainSeams, seams: Seams): number {
  const invocation = invocationOf(argv, dependencies);
  if ("refusal" in invocation) {
    seams.err(invocation.refusal);
    return invocation.exitCode ?? EXIT_USAGE;
  }
  const run = seams.ticket === undefined ? undefined : holdRunOf(seams, seams.ticket);
  return sendNamed(invocation, seams, (named) => keepingHeldLine(named, run));
}

/** `--hold` (HEY-561): the reason it gave, over the rest of the arguments of `call`, with `seams` and `dependencies`. Only a ticket run holds. */
function sendHolding(call: HoldCall, dependencies: MainSeams, seams: Seams): number {
  const { ticket } = seams;
  if (ticket === undefined) {
    seams.err("pr-open: REFUSED -- `--hold` is a ticket run's: no board would know of a hold made outside one. Say why the pull request is a draft with a `Draft-because:` line. Nothing was sent to GitHub.\n");
    return EXIT_USAGE;
  }
  if (isHoldAlone(call.argv)) return holdAlone(holdRunOf(seams, ticket), { rest: call.argv.slice(1), reason: call.reason, edit: (rest) => editUnchecked(rest, seams) });
  return sendNamedHeld(call, dependencies, { ...seams, ticket: { ...ticket, isHolding: true } });
}

/** The invocation of the arguments of `call`, read with `dependencies`, sent as a held draft with the seams `held`. */
function sendNamedHeld(call: HoldCall, dependencies: MainSeams, held: Seams): number {
  const invocation = invocationOf(call.argv, dependencies);
  if ("refusal" in invocation) {
    held.err(invocation.refusal);
    return invocation.exitCode ?? EXIT_USAGE;
  }
  return sendHeld(holdRunOf(held, held.ticket as TicketContext), invocation, { reason: call.reason, send: (adding) => sendNamed(invocation, held, adding) });
}

/** `gh pr edit` of `rest` with no check of the body, through `run`, `git` and `err`: the hold's line alone is added to what GitHub already has. */
const editUnchecked = (rest: string[], { run, git, err }: Seams): number => sendToGitHub("edit", rest, { run, git, err, owner: () => null, arm: false });

/** What a hold of the run of `ticket` is made over, from `seams`. */
const holdRunOf = (seams: Seams, ticket: TicketContext): HoldRun => ({ ticket, host: seams.holdHost ?? defaultHoldHost, git: seams.git ?? defaultGit, slug: () => remoteSlugOf(seams.git ?? defaultGit), err: seams.err });

/**
 * The invocation with its After-merge lines named and what `adding` adds (a hold's line, HEY-561), checked and sent; an After-merge line that cannot be named refuses it before any check.
 * @param given the invocation as given
 * @param seams the seams `main` runs with
 * @param adding what is added to the invocation that is sent, beside the body as given
 */
function sendNamed(given: Invocation, seams: Seams, adding: Adding): number {
  const afterMerge = namingAfterMerge(given, seams.ticket);
  if ("refusal" in afterMerge) {
    seams.err(`${afterMerge.refusal}\n`);
    return EXIT_NOTHING_SENT;
  }
  return sendChecked({ named: adding(afterMerge), given }, seams);
}

/** What `sent` names, the invocation made from the one given, checked and sent with `seams`. */
function sendChecked(sent: InvocationPair, seams: Seams): number {
  const { named, given } = sent;
  const refused = headStep(named, seams);
  if (refused !== null) return refused;
  const settlement = settlementOf(named, seams);
  if (typeof settlement === "number") return settlement;
  return checksBeforeSend({ named, given }, seams, settlement) ?? ownerStampedSend(named, seams, settlement);
}

/**
 * Whether the pull request an `edit` names is merged or closed, read once (HEY-543). After its tree check, so the selector is its number. A `create` has no pull request yet, and with no `pullState` it is taken for open.
 * @param invocation the mode and args `main` was given
 * @param invocation.mode the operation, `create` or `edit`
 * @param invocation.rest the args handed to `gh pr <mode>`
 * @param seams the seams `main` runs with
 * @returns the settlement, or the exit code of the refusal printed
 */
function settlementOf({ mode, rest }: Invocation, seams: Seams): Settlement | number {
  if (mode !== "edit" || seams.pullState === undefined) return { isSettled: false };
  return readSettlement(rest, seams.pullState, seams);
}

/**
 * The settlement of the pull request `rest` names, said when it is settled. A state that cannot be read refuses the edit.
 * @param rest the args handed to `gh pr edit`
 * @param pullState reads a pull request's state
 * @param seams the seams `main` runs with
 */
function readSettlement(rest: string[], pullState: PullStateReader, seams: Seams): Settlement | number {
  const repository = flagAfter(rest, "--repo") ?? REPO;
  try {
    return saidSettlement(rest, namedState(pullState(repository, rest[0])), seams);
  } catch (error) {
    return unreadStateRefusal(`PR #${rest[0]} could not be read from ${repository} (${messageOf(error).split("\n", 1)[0]})`, seams);
  }
}

/**
 * The state read, which an answer that names none is not.
 * @param state what the read answered
 */
function namedState(state: string | null): string {
  if (state === null) throw new Error("the answer names no state");
  return state;
}

/**
 * The settlement `state` makes, with the line that says what a settled pull request is spared.
 * @param rest the args handed to `gh pr edit`
 * @param state the pull request's state
 * @param seams the seams `main` runs with
 * @param seams.git runs one git command
 * @param seams.out prints a note
 */
function saidSettlement(rest: string[], state: string, { git, out }: Seams): Settlement {
  const isSettled = isSettledPull(state);
  if (isSettled) out(`pr-open: #${rest[0]} is ${state.toLowerCase()}, so its files are not compared with ${diffBaseOf(rest, git ?? defaultGit)} and its acceptance is not run.\n`);
  return { isSettled };
}

/**
 * Refuses an edit whose pull request's state is unknown, and names no paperwork as missing.
 * @param what which state could not be read, from where, and why
 * @param seams the seams `main` runs with
 * @param seams.err prints a refusal
 */
function unreadStateRefusal(what: string, { err }: Seams): number {
  err(`pr-open: REFUSED -- the state of ${what}, so it cannot be said whether its files are still to be checked. Nothing was sent to GitHub (HEY-543).\n`);
  return EXIT_NOTHING_SENT;
}

/**
 * The invocation with every After-merge line of a ticket run's ticket named in its body (HEY-343), before any check, so each reads the body that is sent. A changed body is sent as `--body`, and the
 * worker's file is not rewritten; an unchanged one leaves the args as they were.
 * The verify stamp alone is read against the body as given: it holds the hash of the body the worker verified, and the part added here is in no file the worker could verify.
 * @param invocation the invocation as given
 * @param ticket the ticket run's context, absent outside one
 */
function namingAfterMerge<T extends BodyAndRest>(invocation: T, ticket: TicketContext | undefined): T | Refusal {
  if (ticket?.afterMerge === undefined) return invocation;
  const sent = withAfterMergePart(invocation.body, ticket.afterMerge, ticket.keywords);
  if ("refusal" in sent) return sent;
  if (sent.body === invocation.body) return invocation;
  return withBody(invocation, sent.body);
}

function withDefaults(dependencies: MainSeams): Seams {
  return { ...dependencies, out: dependencies.out ?? writeOut, err: dependencies.err ?? writeError, runMutation: dependencies.runMutation ?? runForReal };
}

/**
 * The checks made after the head's refusals and before anything is sent, in the order they always ran: the acceptance file, the checks made before the body is read,
 * the body's own check, and the verify stamp, which is read against the body as given. `null` is "go on".
 * @param invocations the invocation that is sent, and the one `main` was given
 * @param invocations.named the invocation with its After-merge lines named
 * @param invocations.given the invocation as given
 * @param seams the seams `main` runs with
 * @param settlement whether the pull request is merged or closed
 */
function checksBeforeSend({ named, given }: InvocationPair, seams: Seams, settlement: Settlement): number | null {
  return checksBeforeBody(named, seams, settlement) ?? acceptanceStep({ ...named, ...seams, ...settlement })
    ?? verifyStampStep({ ...given, ...seams });
}

/**
 * The refusals the tree and the body make before the acceptance file is looked at, printed and returned as the exit code.
 * @param invocation the mode, body and args `main` was given
 * @param seams the seams `main` runs with
 */
function headStep(invocation: Invocation, seams: Seams): number | null {
  const { mode, body, rest, crossRepo } = invocation;
  const headRefused = headRefusals({ mode, rest, body, git: seams.git, crossRepo, branchHead: seams.branchHead, prHead: seams.prHead, branchPulls: seams.branchPulls,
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
 * @param settlement whether the pull request is merged or closed
 * @param settlement.isSettled a merged or closed one owes no acceptance file
 */
function checksBeforeBody(invocation: Invocation, seams: Seams, { isSettled }: Settlement): number | null {
  const { mode, body, rest } = invocation;
  const noFile = isSettled ? null : acceptanceFileStep(body, rest, { git: seams.git, write: seams.write, err: seams.err });
  if (noFile !== null) return noFile;
  return beforeBodyCheck({ mode, rest, body, isSettled, ticket: seams.ticket, git: seams.git, rootFiles: seams.rootFiles, rowBody: seams.rowBody,
    code: seams.code, openPulls: seams.openPulls, claimedRows: seams.claimedRows, out: seams.out, err: seams.err });
}

/**
 * The invocation `main` checks and sends: the mode, the body, the args `gh` is handed, and the repository a row's
 * Region opens the pull request in (agent-org#753: a row whose Region names another repository opens its pull request
 * THERE, so the branch is asked of that repository), or the refusal to send it with: `create`/`edit` is the only mode,
 * and --body or --body-file is required -- this wrapper checks the body before gh sends it, and cannot check a body it
 * was never given. An `edit` also has its repository settled here (HEY-593).
 * @param argv the CLI's arguments
 * @param dependencies the readers the invocation is asked of
 */
function invocationOf(argv: string[], dependencies: InvocationDependencies): Invocation | Refusal {
  const [mode, ...given] = argv;
  if (mode !== "create" && mode !== "edit") return { refusal: usage() };
  const body = bodyFromArguments(given);
  if (body === null) return { refusal: `pr-open ${mode}: --body or --body-file is required -- this wrapper checks the body before gh sends it, and cannot check a body it was never given. Use \`gh pr ${mode}\` directly, unguarded, for an interactive editor session.\n` };
  const placed = mode === "edit" ? editRepository(given, dependencies.git ?? defaultGit) : { rest: given };
  if ("refusal" in placed) return { refusal: `${placed.refusal}\n`, exitCode: EXIT_NOTHING_SENT };
  const crossRepository = otherRepositoryOf({ mode, rest: given, body, ...dependencies });
  return { mode, body, crossRepo: crossRepository, rest: crossRepository !== null && flagAfter(given, "--repo") === null ? [...placed.rest, "--repo", crossRepository] : placed.rest };
}

/**
 * The refusals the tree and the body make before anything is sent, in the places they always ran: the head's tree
 * (#1344: BEFORE checkBody, because checkBody RUNS the Acceptance -- in this working tree, whatever --head says;
 * A11-464: the person's own session opens a draft when the person asked for one, so it is not asked for a
 * `Draft-because:` line a worker is), and the machinery's (a11ign#5100: after the cheap pure refusals, so the diff is read only for a body that
 * survived them). Null when nothing refuses.
 * @param dependencies the invocation's mode, args and body, and the readers each refusal asks
 */
function headRefusals(dependencies: HeadRefusalDependencies): string | null {
  const isInteractive = dependencies.ticket === undefined && (dependencies.owner ?? ownerOfTree)() === INTERACTIVE_SESSION;
  return headTreeRefusal(dependencies.mode, dependencies.rest, { git: dependencies.git, crossRepo: dependencies.crossRepo ?? undefined, branchHead: dependencies.branchHead }) ?? editTreeRefusal(dependencies.mode, dependencies.rest, { git: dependencies.git, prHead: dependencies.prHead, branchPulls: dependencies.branchPulls })
    ?? (!isInteractive && dependencies.ticket === undefined ? draftRefusal(dependencies.mode, dependencies.rest, dependencies.body) : null) ?? authorshipRefusal(dependencies.mode, dependencies.rest, { git: dependencies.git, login: dependencies.login, lanes: dependencies.lanes })
    ?? machineryRefusal(localDiffReading(dependencies.rest, dependencies.git), dependencies.body);
}

/**
 * The body's own check: `checkBody` runs the Acceptance in this working tree, its lines are printed, and a body that
 * would fail CI's acceptance job is refused with nothing sent. #4123: a bare `#N` is the tracker's, as in `rowsNamed`.
 * @param dependencies the invocation's mode, args and body, the acceptance runner, and the readers the reports ask
 */
function acceptanceStep(dependencies: AcceptanceStepDependencies): number | null {
  const { body, rowLabels } = dependencies;
  const result = checkBody(body, { run: dependencies.runAcceptance, diff: localDiffReading(dependencies.rest, dependencies.git), readFile: dependencies.readFile,
    rowLabels: rowLabels && ((row) => rowLabels(row.number, row.repo ?? REPO)),
    reports: reportsFor(dependencies) });
  for (const line of result.lines) dependencies.out(`${line}\n`);
  if (!result.ok) {
    dependencies.err(`pr-open: REFUSED -- this body would fail CI's own acceptance job; fix it before gh pr ${dependencies.mode} runs (nothing was sent to GitHub).\n`);
    return EXIT_NOTHING_SENT;
  }
  return null;
}

/**
 * The reports a body is checked with: CI's, or the ticket run's, and of those only the ones that read the body alone for a merged or closed pull request.
 * @param step the ticket run if any, and whether the pull request is merged or closed
 * @param step.ticket the ticket run's context, absent outside one
 * @param step.isSettled whether the pull request is merged or closed
 */
function reportsFor({ ticket, isSettled }: AcceptanceStepDependencies): BodyReport[] {
  const reports = ticket === undefined ? CI_BODY_REPORTS : ticketBodyReports(ticket.key, { prReview: ticket.prReview, keywords: ticket.keywords, acceptance: HOME_CHECKOUT !== TICKET_ONLY_CHECKOUT });
  return isSettled ? reports.filter(({ name }) => !DIFF_REPORTS.has(name)) : reports;
}

/**
 * The send itself, for a body that passed every check: the mutation report (#2307: only for a body that will be SENT,
 * and never a reason not to send it), the tree's stamp -- a ticket run's owner is the run, so no tree is stamped and
 * no session is named: the create is sent with no label and no arm (A11-74) -- and the create (A11-464: the person
 * merges what their own session opens, so it is labelled and never armed).
 * @param invocation the invocation's mode, args and body
 * @param seams the ticket if any, and the seams the send and its label ask
 * @param settlement whether the pull request is merged or closed
 * @param settlement.isSettled a merged or closed one has no `Mutation:` command run
 */
function ownerStampedSend(invocation: Invocation, seams: Seams, { isSettled }: Settlement): number {
  const { mode, body, rest } = invocation;
  if (!isSettled) printMutationReport(body, seams.runMutation, seams.out);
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
 * @param step.isSettled the pull request is merged or closed, so its diff is checked against no Region
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
function beforeBodyCheck({ isSettled, mode, rest, body, ticket, git, rootFiles, rowBody, code, openPulls, claimedRows, out, err }: BeforeBodyCheckInput): number | null {
  if (ticket !== undefined) return ticketBodyCheck({ isSettled, mode, rest, body, ticket, git, rootFiles, out, err });
  return (isSettled ? bareClosesStep(body, rest, { git, code, out, err }) : regionStep(body, rest, { git, rowBody, rootFiles, code, openPulls: mode === "create" ? openPulls : undefined, out, err }))
    ?? claimedRowStep(body, rest, { git, code, claimedRows, out, err });
}

function ticketBodyCheck(dependencies: TicketBodyCheckInput): number | null {
  const { mode, rest, body, ticket, git, rootFiles, out, err, isSettled } = dependencies;
  const checked = ticketChecks(mode, rest, { body, ticket, git: git ?? defaultGit, base: diffBaseOf(rest, git ?? defaultGit),
    diff: localDiffReading(rest, git), rootFiles, isSettled });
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
function printMutationReport(body: string, runMutation: CommandRunner, out: LineWriter) {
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
export function mutationReport(body: string, run: CommandRunner): MutationReport {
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
function mutationVerdict(command: string, code: number): MutationVerdict {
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
