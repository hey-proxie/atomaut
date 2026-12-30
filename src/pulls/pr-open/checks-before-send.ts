/** The checks a pull request passes before anything is sent, in the order they always ran. */
import type { BodyReport } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { CI_BODY_REPORTS } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { acceptanceFileStep } from "../../pr-open/acceptance-file-step.ts";
import { checkBody, verifyStampStep } from "../../pr-open/body-check-and-verify-stamp.ts";
import { EXIT_NOTHING_SENT } from "../../pr-open/exit-codes.ts";
import { defaultGit, diffBaseOf, localDiffReading } from "../../pr-open/git-and-row-reads.ts";
import { machineryRefusal } from "../../pr-open/machinery-declaration.ts";
import { ownerOfTree } from "../../pr-open/pr-owner.ts";
import { bareClosesStep, regionStep } from "../../pr-open/region-and-claim-checks.ts";
import { claimedRowStep } from "../../pr-open/region-and-claim-checks/claimed-row-step.ts";
import { editTreeRefusal, headTreeRefusal } from "../../pr-open/tree-and-author-refusals.ts";
import { authorshipRefusal, draftRefusal } from "../../pr-open/tree-and-author-refusals/create-only-refusals.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../../project/project-config.ts";
import { REPO } from "../../project/project-identity.ts";
import { ticketChecks } from "../../ticket-mode/pull-opening/pr-open-ticket.ts";
import { ticketBodyReports } from "../../ticket-mode/pull-opening/pr-open-ticket/body-reports.ts";
import { INTERACTIVE_SESSION } from "../../worktree/worktree-owner-program.ts";
import type { AcceptanceStepDependencies, BeforeBodyCheckInput, HeadRefusalDependencies, Invocation, InvocationPair, Seams, Settlement, TicketBodyCheckInput } from "../pr-open.types.ts";

/** The body reports that run the acceptance or read the diff, which a merged or closed pull request is not asked (HEY-543). */
const DIFF_REPORTS = new Set(["acceptance", "mutation", "first-flow"]);

/**
 * The checks made after the head's refusals and before anything is sent, in the order they always ran: the acceptance file, the checks made before the body is read,
 * the body's own check, and the verify stamp, which is read against the body as given. `null` is "go on".
 * @param invocations the invocation that is sent, and the one `main` was given
 * @param invocations.named the invocation with its After-merge lines named
 * @param invocations.given the invocation as given
 * @param seams the seams `main` runs with
 * @param settlement whether the pull request is merged or closed
 */
export function checksBeforeSend({ named, given }: InvocationPair, seams: Seams, settlement: Settlement): number | null {
  return checksBeforeBody(named, seams, settlement) ?? acceptanceStep({ ...named, ...seams, ...settlement })
    ?? verifyStampStep({ ...given, ...seams });
}

/**
 * The refusals the tree and the body make before the acceptance file is looked at, printed and returned as the exit code.
 * @param invocation the mode, body and args `main` was given
 * @param seams the seams `main` runs with
 */
export function headStep(invocation: Invocation, seams: Seams): number | null {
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
