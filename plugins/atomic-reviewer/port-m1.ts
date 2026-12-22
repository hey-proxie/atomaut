/**
 * Split out of `plugins/atomic-reviewer/port.ts` so every part stays within 500 lines (max-lines burndown, module 52 declarations).,Moved: Claimed, Context, PromptFacts, REVIEW_CAUSE, ReviewerSettings, Seams, Seat, SeatWork, answerSeenDialog, boardOf, checkoutSeam, claimEntriesOf, claimOf, claimWriterOf, closeWorkspace, codeHostOf, expectedHeadOf, filesIn, foldersIn, gateOf, herdrOf, holdingSeat, listedOf, mintOf, modifiedAt, noteOthersSeen, nowOf, onClone, otherSeenOf, peekedReviewState, portWhereGateLoads, pressEnter, promptWords, pullOf, readPane, releaseClaim, repositoryEnvOf, repostEnvOf, reviewDiffOf, reviewDiffSeam, reviewerEnvOf, reviewerTokenMintOf, rootOf, runReleasingSeat, sendPrompt, spawnOf, startReviewer, startStateRefusal, startedDecision, trustCodexFor, withStanding, writeClaimRelease. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ListedAgent } from "../../src/herdr-agents.ts";
import type { CodeHost, ReviewState } from "../../src/plugins/contracts/code-host.ts";
import type {
  ReviewBrief, ReviewerDialog, ReviewerPort, ReviewerRef,
} from "../../src/plugins/contracts/reviewer.ts";
import type {
  DoorRunAsync, ReviewDiff, ReviewerBoard, ReviewerGate, ReviewerHelpers,
} from "../../src/plugins/manifest.ts";
import type { Ensured } from "./codex-trust.ts";
import {
  approvalOnlyRedWords, checkoutNoteWords, reviewDiffWords, reviewWords, rereviewWords,
  standingBlockCommit,
} from "./prompt.ts";
import { answerDialog, type PaneDialog } from "./reviewer-dialog.ts";

/** The cause the reviewer is started for: the gate's `draft-awaiting-verdict`, the one a ready pull request is reviewed under. */
export const REVIEW_CAUSE = "draft-awaiting-verdict";

/**
 * A reviewer's seat for a pull request: its label, number and repository key. A repository the host clones and the project does not declare also names its `repository` and its `clone`, which the
 * gate's calls would otherwise take from the declaration; a declared or primary seat names neither.
 */
export type Seat = { label: string; number: number; key: string; repository?: string; clone?: string };

/** What the port reads of the board and the gate, as one record: `board` is the board's collaborators, and `gate` the gate's modules, each asked when it is used. `trustAnswers` counts the trust dialogs answered for each seat's head (`unblock`). `holding` is what each seat is busy with, by label, until the call that holds it settles (a start, a close or a retire). `checkouts` is the last git call made against each clone (by its path, "" for the primary's), which the next waits for. `idleSince` is when each seat's reviewer was first read between turns for its head (`label@head`, epoch ms), with no other read since (A11-519). */
export type Context = Readonly<{ helpers: ReviewerHelpers; seams: Seams; settings: ReviewerSettings; trustAnswers: Map<string, number>; holding: Map<string, SeatWork>; checkouts: Map<string, Promise<unknown>>; idleSince: Map<string, number> }>;

/** What holds a seat: a call of the port that has not settled. */
type SeatWork = "starting" | "closing" | "retiring" | "continuing";

/**
 * The seams the port runs through, each defaulting to the gate's own function. A default is resolved WHEN IT IS USED, not when the port is made: the plugin is built at activation, before the
 * reviewer's `load()` has read the gate, and a gate that does not load on this host must refuse a start, not the construction.
 */
export type Seams = Readonly<{
  spawn?: ReviewerGate["wake"]["spawnReviewerAsync"];
  checkout?: ReviewerGate["wake"]["prepareReviewCheckoutAsync"];
  /** Works out the pull request's own diff against its base as the code host has it now (A11-375). */
  reviewDiff?: ReviewerGate["wake"]["reviewDiffAsync"];
  removeCheckout?: ReviewerGate["wake"]["removeReviewCheckoutAsync"];
  uncommittedPaths?: (path: string) => Promise<string[]>;
  exists?: (path: string) => boolean;
  /** Where a seat's reviewer keeps its checkout, which holds the verdict file it wrote. */
  checkoutOf?: (label: string) => string;
  /** Mints the reviewer's token in a checkout: the reason it could not, or null when it has one. */
  mint?: (tree: string) => Promise<string | null>;
  /** Runs the verdict door with the reviewer's environment: rejects on a non-zero exit, with the door's stderr. */
  door?: DoorRunAsync;
  now?: () => number;
  /** Waits between the looks a continue takes at an interrupted turn. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Makes Codex trust the repository a review checkout belongs to, before the reviewer starts (A11-221): `rootOf` finds the checkout's clone root (the one Codex resolves a worktree's trust to),
   * `ensure` trusts it when the host file names it, and `log` says what was added. Absent, the port trusts nothing.
   */
  codexTrust?: Readonly<{ rootOf: (tree: string) => Promise<string | null>; ensure: (root: string) => Ensured; log: (line: string) => void }>;
}>;

/** What the host file sets for the reviewer: `fallbackModel` is the model a replacement of a stalled reviewer starts on. */
export type ReviewerSettings = Readonly<{ fallbackModel?: string }>;

/** When the file at `path` was last modified, in milliseconds, or null when it cannot be read. */
export function modifiedAt(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/** The files directly in `dir`, by path, and none when it cannot be listed. */
export function filesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

/** The folders directly in `dir` a reviewer's files may be in: not dot-folders, and not `node_modules`. */
export function foldersIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
      .map((entry) => join(dir, entry.name));
  } catch {
    return [];
  }
}

/** What claiming a head came to: the reviewer may start (`tookOver` names an expired claim it took over, `unclaimed` that it starts WITHOUT a claim and why), or the refusal that starts none (`unclaimed` when the claim is why). */
type Claimed = Readonly<{ tookOver: string | null; unclaimed?: string }> | Readonly<{ refusal: string; unclaimed?: string }>;

/**
 * Runs `work` with the seat held for `doing`, and lets it go however `work` ends. The loop runs between the steps of a start, a close or a retire, so a second call for the seat could begin in the middle of the first: callers ask
 * `holding` before they hold (A11-379).
 */
export async function holdingSeat<T>(context: Context, label: string, doing: SeatWork, work: () => Promise<T>): Promise<T> {
  context.holding.set(label, doing);
  return runReleasingSeat(context, label, work);
}

/** Runs `work`, then lets the seat `label` go from `context`'s `holding`, whether `work` returned or threw. */
async function runReleasingSeat<T>(context: Context, label: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } finally {
    context.holding.delete(label);
  }
}

export async function startReviewer(context: Context, ref: ReviewerRef, { brief, seat, model }: Readonly<{ brief: ReviewBrief | undefined; seat: Seat; model: string | undefined }>): ReturnType<ReviewerPort["start"]> {
  const { pr, head } = ref;
  const { trust } = gateOf(context);
  const board = boardOf(context);
  const state = peekedReviewState(context, pr);
  if (state === null) return { refusal: `no reviewer for ${pr}: the pull request could not be read` };
  const refused = startStateRefusal({ pr, head, trust, state, brief });
  if (refused !== undefined) return { refusal: refused };
  const agents = await listedOf(context);
  if (agents === null) return { refusal: `no reviewer for ${pr}: herdr did not list the ${board.session} session` };
  // A reviewer still holding the label is one for an earlier head: its workspace is closed before the next one starts under the same label.
  const stale = agents.some((agent) => agent.label === seat.label);
  if (stale) await closeWorkspace(board.runAsync, board.session, seat.label);
  const tree = await onClone(context, seat, () => checkoutSeam(context)({ pr: seat.number, session: seat.label, trust: trust.INSIDE, ...expectedHeadOf(state.view, head), ...rootOf(seat) }));
  if ("refusal" in tree) return tree;
  const diff = await reviewDiffOf(context, seat, { view: state.view, head: tree.head });
  if ("refusal" in diff) return { refusal: `no reviewer for ${pr}: ${diff.refusal}` };
  // Codex's trust comes before the claim and the spawn: a repository it has not been told to trust stops the reviewer on a dialog nobody answers (A11-221).
  const untrusted = await trustCodexFor(context, { pr, tree: tree.path });
  if (untrusted !== null) return { refusal: untrusted };
  // The claim comes before the spawn: an instance that holds the head starts nothing, and a claim that cannot be made starts nothing either (A11-149).
  const claimed = await claimOf(context, seat, { pr, head, tree: tree.path, rereview: brief?.rereview !== undefined });
  if ("refusal" in claimed) return claimed;
  // A reviewer started without a claim wrote none, so it has none to give up.
  const giveUpClaim = async () => { if (claimed.unclaimed === undefined) await releaseClaim(context, seat, { pr, head, tree: tree.path }); };
  const started = await spawnOf(context)({ session: seat.label, cause: REVIEW_CAUSE, causeKey: `${pr}@${head}`, trust: trust.INSIDE, ...(model === undefined ? {} : { model }) },
    agents.filter((agent) => agent.label !== seat.label), { run: herdrOf(context), cwd: tree.path, env: reviewerEnvOf(context, seat), ...(boardOf(context).tmpBase === undefined ? {} : { tmpBase: boardOf(context).tmpBase }) });
  if ("refusal" in started) {
    await giveUpClaim();
    return started;
  }
  const prompted = await sendPrompt(context, seat, { state, diff, ...(tree.note === undefined ? {} : { checkoutNote: tree.note }) }, ref, brief);
  if ("refusal" in prompted) {
    await giveUpClaim();
    return { refusal: `no reviewer for ${pr}: ${prompted.refusal}` };
  }
  board.heads.set(seat.label, head);
  return startedDecision({ seat, claimed });
}

const spawnOf = (context: Context) => context.seams.spawn ?? gateOf(context).wake.spawnReviewerAsync;

const checkoutSeam = (context: Context) => context.seams.checkout ?? gateOf(context).wake.prepareReviewCheckoutAsync;

/** The agents herdr lists in the tickets' session, or null when it lists none it can read. */
export function listedOf(context: Context): Promise<ListedAgent[] | null> {
  const { session, runAsync } = boardOf(context);
  return boardOf(context).herdr.readAgentsAsync(runAsync, { session });
}

/** The checkout's `expected` for the head `head` of the pull request `view` describes, so it can be fetched from its branch (HEY-262): none when the view names no branch. PURE. */
function expectedHeadOf(view: ReviewState["view"], head: string): Readonly<{ expected?: Readonly<{ head: string; branch: string }> }> {
  const branch = view.headRefName;
  return typeof branch === "string" && branch !== "" ? { expected: { head, branch } } : {};
}

function peekedReviewState(context: Context, pr: string): ReviewState | null {
  return codeHostOf(context).peekReviewState?.(pr) ?? null;
}

function startStateRefusal({ pr, head, trust, state, brief }: { pr: string; head: string; trust: ReviewerGate["trust"]; state: ReviewState; brief: ReviewBrief | undefined }): string | undefined {
  if (state.trust !== trust.INSIDE) return `no reviewer for ${pr}: its author is outside the org, and the tickets' reviewer starts for the org's own pull requests only`;
  if (state.head !== head) return `no reviewer for ${pr}: its head moved to ${state.head}, so ${head} is no longer to be reviewed`;
  if (!state.settled && brief?.approvalOnlyRed !== true) return `no reviewer for ${pr}: its checks at ${head} have not settled green`;
  return undefined;
}

function startedDecision({ seat, claimed }: { seat: Seat; claimed: Extract<Claimed, { tookOver: string | null }> }): { label: string; tookOver?: string; unclaimed?: string } {
  return { label: seat.label, ...(claimed.tookOver === null ? {} : { tookOver: claimed.tookOver }), ...(claimed.unclaimed === undefined ? {} : { unclaimed: claimed.unclaimed }) };
}

/**
 * Trusts the clone a review checkout belongs to in Codex's config, so Codex does not stop on its "Trust this folder?" dialog (A11-221). The reason no reviewer starts when the config cannot be used
 * (Codex could not start on it either), or null: an entry added, one already there, a root the host file does not name, or a checkout with no clone root all go ahead.
 */
async function trustCodexFor(context: Context, { pr, tree }: { pr: string; tree: string }): Promise<string | null> {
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
 * Claims the head for this instance before its reviewer starts (A11-149). A mint that fails is a refusal, as a claim that cannot be written is. Returns the takeover note when an expired claim
 * was taken over, or the refusal that starts nothing: another instance holds the head, the review is posted, or the claim could not be made.
 *
 * A WRITE GITHUB REFUSED (A11-172), when no other instance holds the head and none has been seen within the lease, is no refusal: this instance is the only one there is, so nobody can review the head
 * twice, and the reviewer starts without a claim (`unclaimed` says why, for the board). Nothing was written, so nothing is released. With a second instance in sight it is a refusal, as it was.
 */
async function claimOf(context: Context, seat: Seat, { pr, head, tree, rereview }: { pr: string; head: string; tree: string; rereview: boolean }): Promise<Claimed> {
  const pull = pullOf(pr);
  if (pull === null) return { refusal: `no reviewer for ${pr}: it is not a pull request url` };
  const minted = await mintOf(context, tree);
  if (minted !== null) return { refusal: `no reviewer for ${pr}: ${minted}` };
  const { repository } = pull;
  const board = boardOf(context);
  const { claims } = board;
  const answer = await claims.claimHead({
    instance: board.instance, now: nowOf(context),
    read: () => claimEntriesOf(context, { repo: repository, sha: head }),
    write: claimWriterOf(context, seat, { repo: repository, sha: head, tree }),
    rereview,
    otherSeen: () => otherSeenOf(context),
  });
  switch (answer.outcome) {
    case "won": return { tookOver: answer.tookOver };
    case "alone": return { tookOver: null, unclaimed: answer.reason };
    case "held": return { refusal: `another instance (\`${answer.instance}\`) holds the review of ${pr} at ${head.slice(0, 8)} since ${new Date(answer.since).toISOString()}; its lease ends ${new Date(answer.since + claims.REVIEW_LEASE_MS).toISOString()}` };
    case "finished": return { refusal: `no reviewer for ${pr}: its review at ${head.slice(0, 8)} is already posted (${answer.description})` };
    case "unclaimed":
      // A claim whose read-back failed may be on GitHub already: released, so it does not hold the head for its whole lease.
      await releaseClaim(context, seat, { pr, head, tree });
      return { refusal: `no reviewer for ${pr}: its claim at ${head.slice(0, 8)} could not be made (${answer.reason}), so none is started`, unclaimed: answer.reason };
  }
}

export const mintOf = (context: Context, tree: string): Promise<string | null> => (context.seams.mint ?? reviewerTokenMintOf(context))(tree);

/** When any other instance was last seen under the claim's context on any head, or null for none (A11-172). */
const otherSeenOf = (context: Context): number | null => {
  const times = [...boardOf(context).seen.values()];
  return times.length === 0 ? null : Math.max(...times);
};

/**
 * Gives up this instance's claim on a head whose reviewer did not start (A11-149), so another instance may take the head now rather than when the lease ends. Best effort: a release that cannot be
 * written leaves the claim to expire with its lease, which is the state a release is for avoiding and no worse.
 */
async function releaseClaim(context: Context, seat: Seat, { pr, head, tree }: { pr: string; head: string; tree: string }): Promise<void> {
  const pull = pullOf(pr);
  if (pull !== null) await writeClaimRelease(context, seat, { repo: pull.repository, sha: head, tree });
}

/** Writes the release of this instance's claim for `seat` under `context`, on the `target`'s `sha` in its `repo`, as its `tree` mints the token. A release that cannot be written is left to expire with its lease. */
async function writeClaimRelease(context: Context, seat: Seat, target: { repo: string; sha: string; tree: string }): Promise<void> {
  try {
    await claimWriterOf(context, seat, target)(boardOf(context).claims.releasedDescriptionOf({ instance: boardOf(context).instance, now: nowOf(context) }));
  } catch {
    // Left to expire with its lease, as the comment above says.
  }
}

/**
 * Writes a status under the claim's context on `sha` in `repo`, as the reviewer role: the identity the door posts as, whose token is minted in the checkout first. The one writer of a claim and of
 * its release (A11-149).
 */
function claimWriterOf(context: Context, seat: Seat, { repo, sha, tree }: { repo: string; sha: string; tree: string }): (description: string) => Promise<void> {
  const environment = gateOf(context).wake.reviewerEnvironment(seat.label, repositoryEnvOf(context, seat), tree);
  return async (description) => {
    const refusal = await codeHostOf(context).writeReviewClaim({ repository: repo, head: sha, description, environment });
    if (refusal !== null) throw new Error(refusal);
  };
}

/** The claim entries of a head, read through the code host, with the other instances they show noted. THROWS the code host's reason when they could not be read. */
async function claimEntriesOf(context: Context, { repo, sha }: { repo: string; sha: string }): Promise<readonly Readonly<{ id: number; description: string; created: number }>[]> {
  const read = await codeHostOf(context).readReviewClaims(repo, sha);
  if ("unreadable" in read) throw new Error(read.unreadable);
  noteOthersSeen(context, read.entries);
  return read.entries;
}

/** The code host the board reads each pull request through: its head, its reviews, its trust and whether its checks settled. */
export const codeHostOf = (context: Context): CodeHost => boardOf(context).codeHost();

/**
 * Writes down which other instances a listing of a head's claim entries shows (A11-172): any status under the claim's context by another instance, whatever its head, says it is there, and that is what lets
 * an instance whose own claim cannot be written tell it is alone. Entries past the lease are dropped from the record, since they say nothing now.
 */
function noteOthersSeen(context: Context, entries: readonly Readonly<{ id: number; description: string; created: number }>[]): void {
  const { claims, instance, seen } = boardOf(context);
  for (const [other, at] of claims.othersSeenIn({ entries, instance })) seen.set(other, Math.max(at, seen.get(other) ?? at));
  const now = nowOf(context);
  for (const [other, at] of seen) if (now - at >= claims.REVIEW_LEASE_MS) seen.delete(other);
}

export const nowOf = (context: Context): number => (context.seams.now ?? Date.now)();

/** The herdr call the gate's functions make: the org's session is retargeted to the tickets' session here, and nothing else about the call changes. */
export function herdrOf(context: Context): (args: string[]) => Promise<string> {
  const { session, runAsync } = boardOf(context);
  return (args) => runAsync(args[0] === "--session" && args[1] === boardOf(context).herdr.ORG_SESSION ? ["--session", session, ...args.slice(2)] : args);
}

/**
 * The pull request's own diff at `head` (A11-375), against the base the code host names for it (`baseRefName` of the review state's `view`), worked out in `seat`'s clone after the git work `context` began there before.
 * Asked for every prompt, a start's and a reprompt's, since the base may have moved in between. A view that names no base is refused by the diff, as a fetch that fails is: the reviewer is never sent a list worked out
 * against the clone's own `origin/<base>`.
 */
export function reviewDiffOf(context: Context, seat: Seat, { view, head }: Readonly<{ view: ReviewState["view"]; head: string }>): Promise<ReviewDiff | Readonly<{ refusal: string }>> {
  const base = typeof view.baseRefName === "string" ? view.baseRefName : "";
  return onClone(context, seat, () => reviewDiffSeam(context)({ pr: seat.number, session: seat.label, base, head, ...rootOf(seat) }));
}

const reviewDiffSeam = (context: Context) => context.seams.reviewDiff ?? gateOf(context).wake.reviewDiffAsync;

/** What a prompt is written from: the pull request as the code host read it, its own diff, and what a start's checkout says of its packages (a reprompt goes to the reviewer that was already told). */
export type PromptFacts = Readonly<{ state: ReviewState; diff: ReviewDiff; checkoutNote?: string }>;

/** Sends the seat's agent its prompt (`promptWords`). */
export async function sendPrompt(context: Context, seat: { label: string; key: string }, facts: PromptFacts, ref: ReviewerRef, brief: ReviewBrief | undefined): Promise<{ sent: true } | { refusal: string }> {
  const words = promptWords(context, seat, facts, ref, brief);
  const board = boardOf(context);
  const { session, runAsync } = board;
  try {
    await runAsync(["--session", session, "agent", "prompt", board.herdr.agentName(seat.label), words]);
    return { sent: true };
  } catch (err) {
    return { refusal: err instanceof Error ? err.message.split("\n")[0] : String(err) };
  }
}

/**
 * What a seat's reviewer is sent (A11-156): the gate's own verdict prompt for the seat's repository, with the ticket's Done-when and the post-merge rule after it, or, for a re-review of a head that
 * already has this reviewer's block, the re-review brief in its place (the gate's prompt says the head has no verdict, which is no longer true of it). Both carry `diff`, the pull request's own diff (A11-375), after the gate's words, and then `checkoutNote` when the checkout has one (HEY-275).
 */
function promptWords(context: Context, seat: { label: string; key: string }, { state, diff, checkoutNote }: PromptFacts, { pr: url, head }: ReviewerRef, brief: ReviewBrief | undefined): string {
  const { orders } = gateOf(context);
  const pr = { ...state.view, repoKey: seat.key };
  if (brief?.rereview !== undefined) {
    return rereviewWords({ number: Number(state.view.number), head, ...withStanding(standingBlockCommit(state.reviews, boardOf(context).verdict.isReviewerAuthor)), pr: url, roleFile: orders.reviewerRoleFile(pr), replies: brief.rereview.replies, ...(brief.rereview.body === undefined ? {} : { body: brief.rereview.body }), ...(brief.rereview.decisions === undefined ? {} : { decided: brief.rereview.decisions }), ...(brief.rereview.planDecisions === undefined ? {} : { planChanged: brief.rereview.planDecisions }), ...(brief.rereview.unsupported === undefined ? {} : { unsupported: brief.rereview.unsupported }), ...(brief.rereview.askedDecision === undefined ? {} : { askedDecision: brief.rereview.askedDecision }), doneWhen: brief.doneWhen, ...(brief.decisions === undefined ? {} : { decisions: brief.decisions }), ...(brief.planDecisions === undefined ? {} : { planDecisions: brief.planDecisions }), ...(brief.escalation === undefined ? {} : { escalation: brief.escalation }), ...(brief.step === undefined ? {} : { step: brief.step }), ...(brief.closing === undefined ? {} : { closing: brief.closing }), ...(state.unrequiredRed === undefined ? {} : { unrequiredRed: state.unrequiredRed }), diff, ...(checkoutNote === undefined ? {} : { checkoutNote }) });
  }
  const gateWords = `${orders.awaitingVerdictPrompt(pr, orders.reviewHeadsOf(state.view, head, "settled"))}${approvalOnlyRedWords(brief)}`;
  return reviewWords([gateWords, reviewDiffWords(diff), ...checkoutNoteWords(checkoutNote)].join("\n\n"), brief, state.unrequiredRed);
}

/** The `standingAt` of a re-review prompt: the `commit` the block it answers is at, when that is known. PURE. */
const withStanding = (commit: string | undefined): { standingAt?: string } => (commit === undefined ? {} : { standingAt: commit });

/** What a cloned-only seat's checkout is made in: its clone, which the gate would otherwise take from the declaration. Nothing for any other seat. */
export function rootOf(seat: Seat): { repoRoot?: string } {
  return seat.clone === undefined ? {} : { repoRoot: seat.clone };
}

/**
 * Runs `git` work against a clone after the work begun against it before. A synchronous start was one uninterrupted block, so two pull requests of one repository never ran `git fetch` and `git worktree add` or `remove` against its clone at the same
 * time; the steps of two starts now interleave, and git's own locks on the clone would refuse one of them (A11-379).
 */
export function onClone<T>(context: Context, seat: Seat, work: () => Promise<T>): Promise<T> {
  const clone = seat.clone ?? "";
  const run = (context.checkouts.get(clone) ?? Promise.resolve()).then(work, work);
  context.checkouts.set(clone, run.catch(() => undefined));
  return run;
}

/** What herdr shows, through `board`, of the visible pane of the agent `label`, or the `unread` that says why it could not be read. */
export async function readPane(board: ReviewerBoard, label: string): Promise<string | { unread: string }> {
  try {
    return await board.runAsync(["--session", board.session, "agent", "read", board.herdr.agentName(label), "--source", "visible"]);
  } catch (err) {
    return { unread: `${label}'s pane could not be read (${board.herdr.firstLine(err)})` };
  }
}

/** Answers the dialog `seen` in the pane of the seat `label` at `head`, pressing through `board`, and counts the answer in `context` when a key was tried. */
export async function answerSeenDialog(context: Context, { board, label, head, seen }: { board: ReviewerBoard; label: string; head: string; seen: PaneDialog }): Promise<ReviewerDialog> {
  const key = `${label}@${head}`;
  const answers = context.trustAnswers.get(key) ?? 0;
  const codex = context.seams.codexTrust;
  let pressed = false;
  const answer = await answerDialog({ seen, answers,
    ensure: codex?.ensure ?? (() => ({ kind: "refused", file: "", reason: "the port is given no Codex trust to ask" })),
    press: () => { pressed = true; return pressEnter(board, label); } });
  // An answer is counted when a key was tried, so a press herdr keeps refusing does not go on for ever.
  if (pressed) context.trustAnswers.set(key, answers + 1);
  return answer;
}

/** Sends `enter` to the seat's agent, which answers the dialog's selected option: whether herdr took it. */
async function pressEnter(board: ReviewerBoard, label: string): Promise<boolean> {
  try {
    await board.runAsync(["--session", board.session, "agent", "send-keys", board.herdr.agentName(label), "enter"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * The environment the verdict door is run with for a repost (A11-485): the reviewer's own, with `GH_REPO` named by the pull request whatever the seat. A seat that is not cloned-only carries no repository, and the door
 * then reads it from the project declaration: where that cannot be read, the door refused the repost for good ("the repository is unknown") although the pull request's URL names the repository the whole time.
 */
export function repostEnvOf(context: Context, seat: Seat, pr: string): Record<string, string> {
  const repository = pullOf(pr)?.repository;
  return { ...(repository === undefined ? {} : { GH_REPO: repository }), ...reviewerEnvOf(context, seat) };
}

/** The pull request's repository (`owner/name`) and number, or null for a url that is none. */
export function pullOf(url: string): { repository: string; number: number } | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]*)(?:[/?#].*)?$/.exec(url);
  return match === null ? null : { repository: match[1], number: Number(match[2]) };
}

/**
 * The environment a reviewer runs with, laid over the reviewer role's (`reviewerEnvironment`): its seat's repository, and the instance's name, which the verdict door writes its finished claim with
 * (A11-149). A door run without it writes no claim.
 */
function reviewerEnvOf(context: Context, seat: Seat): Record<string, string> {
  return { ...repositoryEnvOf(context, seat), ATOMAUT_INSTANCE: boardOf(context).instance };
}

export const boardOf = ({ helpers }: Context) => helpers.board();

/** The environment a cloned-only seat's reviewer runs with: the repository its verdict door posts to, which the declaration would otherwise name. Nothing for any other seat. */
function repositoryEnvOf(context: Context, seat: Seat): Record<string, string> {
  const { host } = gateOf(context);
  return seat.repository === undefined ? {} : { GH_REPO: seat.repository, [host.HOST_CONFIG_ENV]: host.hostConfigPath() };
}

/** The reviewer's token mint in a checkout, as the gate's own refresh makes it (A11-83): the reason it cannot, or null when the reviewer has a token. */
function reviewerTokenMintOf(context: Context): (tree: string) => Promise<string | null> {
  return (tree) => {
    const { wake } = gateOf(context);
    return wake.reviewerTokenMinterAsync(wake.reviewerAppOf())(tree);
  };
}

export const gateOf = ({ helpers }: Context): ReviewerGate => helpers.gate();

/** Closes the workspace a label holds in the session, if herdr lists it. */
async function closeWorkspace(run: (args: string[]) => Promise<string>, session: string, label: string): Promise<void> {
  const workspaces = JSON.parse(await run(["--session", session, "workspace", "list"]))?.result?.workspaces ?? [];
  const id = workspaces.find((w: { label?: unknown }) => w?.label === label)?.workspace_id;
  if (typeof id === "string") await run(["--session", session, "workspace", "close", id]);
}

/**
 * The port for a host where the gate does not load (a host with no `primary`): it starts nothing and holds nothing, answering as an empty session would, so a caller that asks before it reads
 * `refusal()` gets an answer and not the gate's own exception. `refusal` is asked at each call, so a gate that loads later is the port again.
 */
export function portWhereGateLoads(port: ReviewerPort, refusal: () => string | null): ReviewerPort {
  const refused = (pr: string): string => `no reviewer for ${pr}: the reviewer's gate does not load on this host: ${refusal()}`;
  const loads = (): boolean => refusal() === null;
  return {
    start: async (ref, brief, how) => (loads() ? port.start(ref, brief, how) : { refusal: refused(ref.pr) }),
    progress: async (ref) => (loads() ? (await port.progress?.(ref)) ?? null : null),
    nudge: async (ref) => (loads() && port.nudge !== undefined ? port.nudge(ref) : { refusal: refused(ref.pr) }),
    live: async (ref) => loads() && port.live(ref),
    close: async (ref) => (loads() ? port.close(ref) : { refusal: refused(ref.pr) }),
    retire: async (pr, how) => (loads() ? port.retire(pr, how) : { refusal: refused(pr) }),
    listedPulls: async () => (loads() ? port.listedPulls() : []),
    settled: async (ref) => (loads() ? port.settled(ref) : "gone"),
    verdictFileOf: (ref) => (loads() ? port.verdictFileOf(ref) : null),
    repostVerdict: async (ref, file) => (loads() ? port.repostVerdict(ref, file) : { refusal: refused(ref.pr), final: true }),
    reprompt: async (ref, brief) => (loads() ? port.reprompt(ref, brief) : { refusal: refused(ref.pr) }),
    unblock: async (ref) => (loads() ? (await port.unblock?.(ref)) ?? null : null),
  };
}
