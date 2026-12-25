/**
 * The brief a reviewer is started with for a pull request (A11-156): the ticket's Done-when and Acceptance, its decisions and the plan's, the closed work of its earlier pull requests, the step a partial pull request is judged against, and the word its ticket is named with.
 */
import { type ReviewState } from "../reviewer-port/reviewer-port.ts";
import { isWaitingOnlyForReview } from "./pool-approval-coverage.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { closedWorkLines, closedWorkOf } from "../brief-text/closed-work-account.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { contractOf } from "../brief-text/done-when.ts";
import { partialLineOf, partialStepOf } from "../board-view/plan-steps.ts";
import { judgedStepOf } from "../brief-text/judged-step.ts";
import { closingWordOf, isLeavingTicketOpen } from "../brief-text/closing-word.ts";
import type { Sibling } from "../brief-text/closing-word.types.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import { planDecisions, planStepSection } from "../pool-ticket-text/pool-ticket-text.ts";
import { refreshTicketText } from "./pool-held-text.ts";
import { escalationList } from "../decisions/escalation.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import type { ReviewBrief, ReviewClosing, ReviewStep } from "../../plugins/contracts/reviewer.types.ts";
import type { PullState } from "../ticket-source/source.ts";

/**
 * The pull request body a reviewer reads, as the host gave it; empty when the host gave none.
 * @param state the pull request's review state, as the host gave it
 */
export const bodyOf = (state: ReviewState): string => String(state.view.body ?? "");

/**
 * What the pool tells a reviewer of the ticket behind `url` (A11-156): the Done-when and Acceptance (HEY-302) of the run that holds the pull request, since the reviewer cannot read the tracker, and the ticket's explicit decisions (A11-213), which bind the reviewer ahead of its general rules. Null when no run holds
 * it (one a person opened, or a run since removed) or its ticket has no such section: the reviewer is then told the pull request is the only copy of the contract it has.
 * A pull request whose body says `Partial: step N of M` also carries the step it is judged against (A11-175, `judged-step.ts`, HEY-323), with the plan's section for it when the run that holds the pull request has a plan file with one, else null.
 * It carries the word it names its ticket with (`closing`, A11-274) when its run holds other pull requests, its body names a step, or its `Partial:` line leaves the ticket to do (HEY-140).
 * The ticket is read from the tracker first (HEY-207), so the brief holds what the ticket says now. The plan's decisions bind the reviewer beside the ticket's, and the escalation list is the one thing they cannot override. The reviewer cannot read the ticket's folder, so it is handed what the ticket's earlier pull requests held when they were closed unmerged.
 * @param ctx the pool
 * @param url the pull request's address
 * @param state the pull request's review state, as read
 */
export async function briefOf(ctx: PoolContext, url: string, state: ReviewState): Promise<ReviewBrief> {
  const held = await refreshedHeldBy(ctx, url);
  const ticket = ticketPartOf(ctx, { url, state, held });
  const closing = held === undefined ? null : await closingOf({ ctx, url, held, body: bodyOf(state) });
  return briefOfParts(ticket, { approvalOnlyRed: await isWaitingOnlyForReview(ctx, url, state), closing });
}

/**
 * The word the pull request at `url` names its ticket with (A11-274), from its `body`'s `Partial:` line and step and the run's other pull requests: one the run last read merged (`pullStates`) is merged, since that is final, and any other is read from the host now,
 * since an open one may have merged and a closed one reopened since the run's read. Null when the run holds no other and the body names no step and no `Partial:` line that leaves the ticket to do, so the reviewer judges the word as before, and when a sibling's state cannot be read:
 * a word worked out from a guess would be told to the reviewer as a fact.
 * @param on the pool, the pull request's address, the run that holds it, and its body
 * @param on.ctx the pool
 * @param on.url the pull request's address
 * @param on.held the run that holds the pull request
 * @param on.body the pull request's body
 */
async function closingOf({ ctx, url, held, body }: Readonly<{ ctx: PoolContext; url: string; held: Entry; body: string }>): Promise<ReviewClosing | null> {
  const others = pullsOf(held).filter((pull) => pull.url !== url);
  const [step, partial] = [partialStepOf(body), partialLineOf(body)];
  if (others.length === 0 && step === null && !isLeavingTicketOpen(partial)) return null;
  const siblings = await Promise.all(others.map(async (pull) => ({ url: pull.url, state: held.pullStates?.[pull.url] === "merged" ? "merged" as const : await hostStateOf(ctx, pull.url) })));
  const known = siblings.filter((sibling): sibling is Sibling => sibling.state !== null);
  return known.length < siblings.length ? null : closingWordOf({ key: held.ticket.key, step, partial, siblings: known });
}

/**
 * A pull request's state as the host says it now, in the run's words, or null when the host does not say.
 * @param ctx the pool
 * @param url the pull request's address
 */
async function hostStateOf(ctx: PoolContext, url: string): Promise<PullState | null> {
  const state = (await ctx.codeHost.readPullState(url))?.toLowerCase();
  return state === "open" || state === "merged" || state === "closed" ? state : null;
}

async function refreshedHeldBy(ctx: PoolContext, url: string): Promise<Entry | undefined> {
  const holder = heldBy(ctx, url);
  if (holder !== undefined) await refreshTicketText(ctx, holder.ticket.key);
  return heldBy(ctx, url);
}

type TicketPart = Readonly<{ doneWhen: string | null; decisions: string | null; planned: string | null; closedWork: string | null; step: ReviewStep | null; authorModels: readonly string[] }>;

function ticketPartOf(ctx: PoolContext, { url, state, held }: Readonly<{ url: string; state: ReviewState; held: Entry | undefined }>): TicketPart {
  const step = reviewStepOf(ctx, held, { url, body: bodyOf(state) });
  const decisions = decisionsOf(held?.ticket.description);
  const planned = held === undefined ? null : planDecisions(ctx, held.ticket.key);
  const closedWork = held === undefined ? null : closedWorkLines(closedWorkOf(ticketDir(ctx.settings, held.ticket.key)));
  return { doneWhen: contractOf(held?.ticket.description), decisions, planned, closedWork, step, authorModels: authorModelsOf(held) };
}

/** The models that wrote the work of the run `held`: its own, then those its recorded rounds spent tokens on (HEY-397). None with no run. */
function authorModelsOf(held: Entry | undefined): readonly string[] {
  if (held === undefined) return [];
  const spent = (held.outcomeRun?.rounds ?? []).flatMap(({ tokens }) => Object.keys(tokens ?? {}));
  return [...new Set([held.model, ...spent])].filter((model) => typeof model === "string" && model !== "");
}

/** The step the pull request `pull` is judged against, from its address, its body and the run `held` that holds it, with the plan's section for it read through `ctx`, or null when there is none to judge. */
function reviewStepOf(ctx: PoolContext, held: Entry | undefined, pull: Readonly<{ url: string; body: string }>): ReviewStep | null {
  const step = judgedStepOf(pull.body, held?.steps ?? [], pull.url);
  return step === null ? null : { ...step, section: held === undefined ? null : planStepSection(ctx, held.ticket.key, step.step) };
}

function briefOfParts({ doneWhen, decisions, planned, closedWork, step, authorModels }: TicketPart, { approvalOnlyRed, closing }: Readonly<{ approvalOnlyRed: boolean; closing: ReviewClosing | null }>): ReviewBrief {
  return {
    doneWhen,
    ...(approvalOnlyRed ? { approvalOnlyRed } : {}),
    ...(decisions === null ? {} : { decisions }),
    ...(planned === null ? {} : { planDecisions: planned, escalation: escalationList() }),
    ...(closedWork === null ? {} : { closedWork }),
    ...(step === null ? {} : { step }),
    ...(closing === null ? {} : { closing }),
    ...(authorModels.length === 0 ? {} : { authorModels }),
  };
}
