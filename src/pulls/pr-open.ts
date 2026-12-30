// @ts-check
/**
 * Every check that reads GitHub or a ticket is wired in the entry block or in `runFromCli`, never in `main`, so the tests that call `main` directly reach no GitHub.
 */
import { gh as ghRead } from "../board/board-data.ts";
import { lookupClaimedRowsOfTrackers, trackerReposFor } from "../closes-mismatch-check/closes-mismatch-check-program.ts";
import { runForReal } from "../pr-open/body-check-and-verify-stamp.ts";
import { sendToGitHub, writeError } from "../pr-open/create-send-and-labels.ts";
import { EXIT_NOTHING_SENT, EXIT_USAGE } from "../pr-open/exit-codes.ts";
import { defaultBranchHead, defaultBranchPulls, defaultGit, defaultLabelExists, defaultPullState, defaultRowBody, defaultRowLabels, defaultVerifyStamp } from "../pr-open/git-and-row-reads.ts";
import { messageOf } from "../pr-open/invocation-arguments.ts";
import { ownerOfPr } from "../pr-open/pr-owner.ts";
import { remoteSlugOf } from "../pr-open/region-and-claim-checks/checkout-repository.ts";
import { unstampableRefusal } from "../pr-open/tree-and-author-refusals/create-only-refusals.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { writeAcceptanceFile } from "../specs/acceptance-file.ts";
import { defaultHoldHost } from "../ticket-mode/pull-opening/hold-host.ts";
import { holdAlone, isHoldAlone, keepingHeldLine, sendHeld, takeHold } from "../ticket-mode/pull-opening/hold-pull.ts";
import type { Adding, HoldRun } from "../ticket-mode/pull-opening/hold-pull.types.ts";
import { readTicketContext } from "../ticket-mode/pull-opening/pr-open-ticket.ts";
import type { TicketContext } from "../ticket-mode/pull-opening/pr-open-ticket.types.ts";
import { TICKET_ENV } from "../ticket-mode/worktree-command.ts";
import { openPullsOf } from "../ticket-port/open-pulls.ts";
import { INTERACTIVE_SESSION } from "../worktree/worktree-owner-program.ts";
import type { CliSeams, HoldCall, Invocation, InvocationPair, MainOptions, MainSeams, Seams, Settlement } from "./pr-open.types.ts";
import { checksBeforeSend, headStep } from "./pr-open/checks-before-send.ts";
import { invocationOf, namingAfterMerge } from "./pr-open/invocation.ts";
import { printMutationReport } from "./pr-open/mutation-report.ts";
import { settlementOf } from "./pr-open/settlement.ts";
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

function withDefaults(dependencies: MainSeams): Seams {
  return { ...dependencies, out: dependencies.out ?? writeOut, err: dependencies.err ?? writeError, runMutation: dependencies.runMutation ?? runForReal };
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
