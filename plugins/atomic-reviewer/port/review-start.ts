/**
 * Starting a seat's reviewer on a head: the checks that let it start, its checkout and diff, the Codex trust it needs, the claim, the spawn, and the prompt it is sent. Also the re-prompt of a reviewer already running.
 */
import type { ListedAgent } from "../../../src/agents/herdr-agents.ts";
import type { ReviewState } from "../../../src/plugins/contracts/code-host/review.types.ts";
import type { PromptAnswer, ReviewBrief, ReviewerPort, ReviewerRef } from "../../../src/plugins/contracts/reviewer.types.ts";
import type { ReviewDiff } from "../../../src/plugins/manifest.ts";
import type { ReviewerBoard } from "../../../src/plugins/manifest/reviewer.types.ts";
import { postingOrder } from "../posting-order.ts";
import { rereviewWords, reviewWords } from "../prompt.ts";
import { checkoutNoteWords } from "../prompt/checkout-rules.ts";
import { reviewDiffWords } from "../prompt/own-diff.ts";
import { approvalOnlyRedWords } from "../prompt/red-checks.ts";
import { standingBlockCommit } from "../prompt/standing-block.ts";
import { markReady } from "./checkout-ready.ts";
import { engineForStart, engineOrderOf, keepSeatEngine, modelOrderOf, promptEngineWords, seatEngineOf } from "./engines.ts";
import { closeWorkspace, herdrOf, listedOf } from "./herdr-reads.ts";
import { boardOf, checkoutPathOf, checkoutSeam, codeHostOf, gateOf, onClone, reviewDiffSeam, spawnOf } from "./port-context.ts";
import type { Context, Seat } from "./port-context.types.ts";
import { claimOf, releaseClaim } from "./review-claims.ts";
import type { ExpectedCheckout, PortRefusal, PromptFacts, PromptPlan, PullTree, SentPrompt, SpawnPlan, StandingAt, StartedDecision, StartedDecisionOptions, StartFor, StartPlan, StartStateCheck, ViewHead } from "./review-start.types.ts";
import { forgetIdle } from "./reviewer-status.ts";
import { reviewerEnvironmentOf, rootOf, seatOf } from "./seats.ts";

/** The cause the reviewer is started for: the gate's `draft-awaiting-verdict`, the one a ready pull request is reviewed under. */
export const REVIEW_CAUSE = "draft-awaiting-verdict";

export async function startReviewer(context: Context, ref: ReviewerRef, start: StartFor): ReturnType<ReviewerPort["start"]> {
  const state = startableStateOf(context, ref, start.brief);
  if ("refusal" in state) return state;
  const chosen = await engineForStart(context);
  if ("refusal" in chosen) return { refusal: `no reviewer for ${ref.pr}: ${chosen.refusal}` };
  const agents = await listedOf(context);
  if (agents === null) return { refusal: `no reviewer for ${ref.pr}: herdr did not list the ${boardOf(context).session} session` };
  await closeEarlierWorkspace(boardOf(context), start.seat.label, agents);
  return startInCheckout(context, { ref, start, state, agents, engine: chosen.engine });
}

function startableStateOf(context: Context, { pr, head }: ReviewerRef, brief: ReviewBrief | undefined): ReviewState | PortRefusal {
  const { trust } = gateOf(context);
  const state = peekedReviewState(context, pr);
  if (state === null) return { refusal: `no reviewer for ${pr}: the pull request could not be read` };
  const refused = startStateRefusal({ pr, head, trust, state, brief });
  return refused === undefined ? state : { refusal: refused };
}

/**
 * Closes the workspace of the seat's reviewer from an earlier head: a reviewer still holding the label is one for that head, and its workspace is closed before the next one starts under the same label.
 * @param board the board the workspace is closed through
 * @param label the seat's label
 * @param agents the agents herdr lists in the session
 */
async function closeEarlierWorkspace(board: ReviewerBoard, label: string, agents: readonly ListedAgent[]): Promise<void> {
  const isStale = agents.some((agent) => agent.label === label);
  if (isStale) await closeWorkspace(board.runAsync, board.session, label);
}

async function startInCheckout(context: Context, plan: StartPlan): ReturnType<ReviewerPort["start"]> {
  const { ref: { pr, head }, start: { brief, seat, claimWaits }, state } = plan;
  const tree = await readyCheckoutOf(context, plan);
  if ("refusal" in tree) return tree;
  const diff = await reviewDiffOf(context, seat, { view: state.view, head: tree.head });
  if ("refusal" in diff) return { refusal: `no reviewer for ${pr}: ${diff.refusal}` };
  const untrusted = plan.engine === "codex" ? await trustCodexFor(context, { pr, tree: tree.path }) : null;
  if (untrusted !== null) return { refusal: untrusted };
  const claimed = await claimOf(context, seat, { pr, head, tree: tree.path, rereview: brief?.rereview !== undefined, claimWaits });
  if ("refusal" in claimed) return claimed;
  return spawnAndPrompt(context, { ...plan, tree, diff, claimed });
}

/** The checkout of the `seat` for the `head` of the pull request `state` describes, as `ref` and `start` name them, made through `context`, and recorded as ready where it keeps such records (HEY-535). */
async function readyCheckoutOf(context: Context, { ref: { head }, start: { seat }, state }: StartPlan) {
  const tree = await onClone(context, seat, () => checkoutSeam(context)({ pr: seat.number, session: seat.label, trust: gateOf(context).trust.INSIDE, ...expectedHeadOf(state.view, head), ...rootOf(seat) }));
  if (!("refusal" in tree) && context.seams.ready !== undefined) await markReady(context.seams.ready, { label: seat.label, head: tree.head, isReviewedBefore: boardOf(context).heads.get(seat.label) === tree.head });
  return tree;
}

/** The checkout's `expected` for the head `head` of the pull request `view` describes, so it can be fetched from its branch (HEY-262): none when the view names no branch. PURE. */
function expectedHeadOf(view: ReviewState["view"], head: string): ExpectedCheckout {
  const branch = view.headRefName;
  return typeof branch === "string" && branch !== "" ? { expected: { head, branch } } : {};
}

function peekedReviewState(context: Context, pr: string): ReviewState | null {
  return codeHostOf(context).peekReviewState?.(pr) ?? null;
}

function startStateRefusal({ pr, head, trust, state, brief }: StartStateCheck): string | undefined {
  if (state.trust !== trust.INSIDE) return `no reviewer for ${pr}: its author is outside the org, and the tickets' reviewer starts for the org's own pull requests only`;
  if (state.head !== head) return `no reviewer for ${pr}: its head moved to ${state.head}, so ${head} is no longer to be reviewed`;
  if (!state.settled && brief?.approvalOnlyRed !== true) return `no reviewer for ${pr}: its checks at ${head} have not settled green`;
  return undefined;
}

async function spawnAndPrompt(context: Context, plan: SpawnPlan): ReturnType<ReviewerPort["start"]> {
  const started = await spawnSeat(context, plan);
  if ("refusal" in started) return abandonStart(context, plan, started);
  const { ref: { pr, head }, start: { seat, brief }, state, diff, tree } = plan;
  const runs = { engine: plan.engine, model: started.profile.model };
  const prompted = await sendPrompt({ context, seat, facts: { state, diff, ...(tree.note !== undefined && { checkoutNote: tree.note }) }, ref: plan.ref, brief, runs });
  if ("refusal" in prompted) return abandonStart(context, plan, { refusal: `no reviewer for ${pr}: ${prompted.refusal}` });
  boardOf(context).heads.set(seat.label, head);
  keepSeatEngine(context, seat.label, { head, ...runs });
  return startedDecision({ seat, claimed: plan.claimed });
}

function startedDecision({ seat, claimed }: StartedDecisionOptions): StartedDecision {
  return { label: seat.label, ...(claimed.tookOver !== null && { tookOver: claimed.tookOver }), ...(claimed.unclaimed !== undefined && { unclaimed: claimed.unclaimed }) };
}

async function spawnSeat(context: Context, { ref: { pr, head }, start: { model: fallbackModel, seat, brief }, agents, tree, engine }: SpawnPlan) {
  return spawnOf(context)({ session: seat.label, cause: REVIEW_CAUSE, causeKey: `${pr}@${head}`, trust: gateOf(context).trust.INSIDE, ...engineOrderOf(context, engine), ...modelOrderOf(engine, { authorModels: brief?.authorModels, fallbackModel }) },
    agents.filter((agent) => agent.label !== seat.label), { run: herdrOf(context), cwd: tree.path, env: reviewerEnvironmentOf(context, seat), ...startOptionsOf(boardOf(context)) });
}

/**
 * What the board gives a reviewer's start: where its temporary folders are made, and what puts its pane in its scope. PURE.
 * @param board the board the reviewer reads through
 * @param board.tmpBase the base of its `TMPDIR`
 * @param board.memoryFolders the place of its memory folder
 * @param board.scopePane scopes its pane before its agent starts
 */
function startOptionsOf({ tmpBase, memoryFolders, scopePane }: ReturnType<typeof boardOf>) {
  return { ...(tmpBase !== undefined && { tmpBase }), ...(memoryFolders !== undefined && { memoryFolders }), ...(scopePane !== undefined && { scopePane }) };
}

async function abandonStart(context: Context, plan: SpawnPlan, refusal: PortRefusal): ReturnType<ReviewerPort["start"]> {
  await giveUpClaim(context, plan);
  return refusal;
}

/**
 * Gives up the claim a start made, unless the reviewer started without one: a reviewer started without a claim wrote none, so it has none to give up (A11-149).
 * @param context the port's state
 * @param plan the start's plan, with its claim
 */
async function giveUpClaim(context: Context, plan: SpawnPlan): Promise<void> {
  const { pr, head } = plan.ref;
  if (plan.claimed.unclaimed === undefined) await releaseClaim(context, plan.start.seat, { pr, head, tree: plan.tree.path });
}

/**
 * Trusts the clone a review checkout belongs to in Codex's config, so Codex does not stop on its "Trust this folder?" dialog (A11-221). The reason no reviewer starts when the config cannot be used
 * (Codex could not start on it either), or null: an entry added, one already there, a root the host file does not name, or a checkout with no clone root all go ahead. `context` is the port's, and `pr` and `tree`
 * the pull request and its checkout. It runs before the claim and the spawn: a repository Codex has not been told to trust stops the reviewer on a dialog nobody answers.
 */
async function trustCodexFor(context: Context, { pr, tree }: PullTree): Promise<string | null> {
  const codex = context.seams.codexTrust;
  if (codex === undefined) return null;
  const root = await codex.rootOf(tree);
  if (root === null) return null;
  const answer = codex.ensure(root);
  if (answer.kind === "refused") return `no reviewer for ${pr}: ${answer.reason}`;
  if (answer.kind === "added") codex.log(`codex now trusts ${answer.root}: the reviewer of ${pr} starts in it`);
  return null;
}

/**
 * The pull request's own diff at `head` (A11-375), against the base the code host names for it (`baseRefName` of the review state's `view`), worked out in `seat`'s clone after the git work `context` began there before.
 * Asked for every prompt, a start's and a reprompt's, since the base may have moved in between. A view that names no base is refused by the diff, as a fetch that fails is: the reviewer is never sent a list worked out
 * against the clone's own `origin/<base>`.
 */
function reviewDiffOf(context: Context, seat: Seat, { view, head }: ViewHead): Promise<ReviewDiff | PortRefusal> {
  const base = typeof view.baseRefName === "string" ? view.baseRefName : "";
  return onClone(context, seat, () => reviewDiffSeam(context)({ pr: seat.number, session: seat.label, base, head, ...rootOf(seat) }));
}

/** What a prompt is written from: the pull request as the code host read it, its own diff, and what a start's checkout says of its packages (a reprompt goes to the reviewer that was already told). */

/**
 * Sends the seat's agent its prompt (`promptWords`, then what its engine adds, then how to post, HEY-443), written from the facts, ref and brief `plan` holds, to its seat.
 */
async function sendPrompt(plan: PromptPlan): Promise<SentPrompt> {
  const { context, seat, runs } = plan;
  const words = [promptWords(plan), promptEngineWords(context, runs), postingWords(plan)].filter((part) => part !== "").join("\n\n");
  const board = boardOf(context);
  const { session, runAsync } = board;
  try {
    await runAsync(["--session", session, "agent", "prompt", board.herdr.agentName(seat.label), words]);
    return { sent: true };
  } catch (error) {
    return { refusal: Error.isError(error) ? error.message.split("\n", 1)[0] : String(error) };
  }
}

/** How the reviewer of `seat` posts its verdict for `ref` (HEY-443): the file and the command, filled in for this pull request and this checkout, read through `context`. */
function postingWords({ context, seat, ref }: Pick<PromptPlan, "context" | "seat" | "ref">): string {
  return postingOrder({ number: seat.number, repository: seat.pullRepository, head: ref.head, session: seat.label, door: gateOf(context).doorPath.reviewerDoorPath(), checkout: checkoutPathOf(context, seat.label) });
}

/** The `standingAt` of a re-review prompt: the `commit` the block it answers is at, when that is known. PURE. */
const withStanding = (commit: string | undefined): StandingAt => (commit === undefined ? {} : { standingAt: commit });

/**
 * What a seat's reviewer is sent (A11-156): the gate's own verdict prompt for the seat's repository, with the ticket's Done-when and the post-merge rule after it, or, for a re-review of a head that
 * already has this reviewer's block, the re-review brief in its place (the gate's prompt says the head has no verdict, which is no longer true of it). Both carry `diff`, the pull request's own diff (A11-375), after the gate's words, and then `checkoutNote` when the checkout has one (HEY-275).
 * `context` is the port's, `seat` the seat, and `facts`, `ref` and `brief` are what the prompt is written from.
 */
function promptWords({ context, seat, facts, ref, brief }: Omit<PromptPlan, "runs">): string {
  const { state, diff, checkoutNote } = facts;
  const { pr: url, head } = ref;
  const { orders } = gateOf(context);
  const pr = { ...state.view, number: seat.number, repoKey: seat.key };
  if (brief?.rereview !== undefined) {
    const standing = withStanding(standingBlockCommit(state.reviews, boardOf(context).verdict.isReviewerAuthor));
    return rereviewWords({ number: Number(state.view.number), head, ...standing, pr: url, roleFile: orders.reviewerRoleFile(pr), replies: brief.rereview.replies, ...(brief.rereview.body !== undefined && { body: brief.rereview.body }), ...(brief.rereview.decisions !== undefined && { decided: brief.rereview.decisions }), ...(brief.rereview.planDecisions !== undefined && { planChanged: brief.rereview.planDecisions }), ...(brief.rereview.unsupported !== undefined && { unsupported: brief.rereview.unsupported }), ...(brief.rereview.askedDecision !== undefined && { askedDecision: brief.rereview.askedDecision }), doneWhen: brief.doneWhen, ...(brief.decisions !== undefined && { decisions: brief.decisions }), ...(brief.planDecisions !== undefined && { planDecisions: brief.planDecisions }), ...(brief.escalation !== undefined && { escalation: brief.escalation }), ...(brief.step !== undefined && { step: brief.step }), ...(brief.closing !== undefined && { closing: brief.closing }), ...(state.unrequiredRed !== undefined && { unrequiredRed: state.unrequiredRed }), diff, ...(checkoutNote !== undefined && { checkoutNote }) });
  }
  const gateWords = `${orders.awaitingVerdictPrompt(pr, orders.reviewHeadsOf(pr, head, "settled"))}${approvalOnlyRedWords(brief)}`;
  return reviewWords([gateWords, reviewDiffWords(diff), ...checkoutNoteWords(checkoutNote)].join("\n\n"), brief, state.unrequiredRed);
}

export async function repromptReviewer(context: Context, ref: ReviewerRef, brief: ReviewBrief | undefined): Promise<PromptAnswer> {
  const { pr } = ref;
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  if (context.holding.get(seat.label) === "retiring") return { refusal: `no reprompt for ${pr}: its reviewer is being retired` };
  const facts = await promptFactsOf(context, seat, ref);
  if ("refusal" in facts) return { refusal: `no reprompt for ${pr}: ${facts.refusal}` };
  const sent = await sendPrompt({ context, seat, facts, ref, brief, runs: seatEngineOf(context, seat.label, ref.head) });
  if ("refusal" in sent) return { refusal: `no reprompt for ${pr}: ${sent.refusal}` };
  forgetIdle(context, seat.label);
  return { prompted: true };
}

/** What `seat`'s prompt for `ref` is written from, through `context`: the pull request as the code host last read it, and its own diff worked out now (A11-375); or why there is none, an outside author's pull request among them, since the gate posts for its reviewer (HEY-443). */
async function promptFactsOf(context: Context, seat: Seat, ref: ReviewerRef): Promise<PromptFacts | PortRefusal> {
  const state = codeHostOf(context).peekReviewState?.(ref.pr) ?? null;
  if (state === null) return { refusal: "the pull request could not be read" };
  if (state.trust !== gateOf(context).trust.INSIDE) return { refusal: "its author is outside the org, and the gate posts for its reviewer" };
  const diff = await reviewDiffOf(context, seat, { view: state.view, head: ref.head });
  return "refusal" in diff ? diff : { state, diff };
}
