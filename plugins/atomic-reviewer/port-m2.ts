/**
 * Split out of `plugins/atomic-reviewer/port.ts` so every part stays within 500 lines (max-lines burndown, module 62 declarations).,Moved: BETWEEN_TURNS_STATUSES, BLOCKED_STATUS, CONTINUE_WORDS, Clones, DOOR_WORDS, DoorWord, FINAL_DOOR_EXITS, INTERRUPT_LOOK_MS, INTERRUPT_WAIT_MS, REPORTED_PATHS, REVIEWER_ENDED_CONFIRM_MS, VerdictFile, betweenTurnsForLong, checkoutPathOf, cloneKeysOf, clonedSeatOf, closeAll, closeHeld, closeReviewer, continueHeld, discardReport, doorOf, doorReason, doorWordOf, endedOrWorking, existsOf, firstLineOfDescriptor, firstLineOfFile, forgetIdle, forgetTrustAnswers, interrupt, interruptAndPrompt, interruptThenPrompt, isJudged, isSeatWorking, listedPullUrls, liveReviewer, newerOf, nudgeReviewer, postThroughDoor, progressOfReviewer, promptFactsOf, readProgress, readUncommittedPaths, removeCheckoutOf, repoKeyOf, repositoryOfKey, repostReviewerVerdict, repromptReviewer, retireHeld, retireReviewer, seatOf, settledReviewer, startReviewerOnce, toAgent, turnStopped, unblockReviewer, uncommittedOf, uncommittedPathsOf, verdictFileIn, verdictFileOf, verdictWordOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { closeSync, existsSync, openSync, readSync } from "node:fs";
import type { ListedAgent } from "../../src/herdr-agents.ts";
import type {
  CloseAnswer, PromptAnswer, RepostAnswer, RetireAnswer, ReviewBrief, ReviewerDialog,
  ReviewerPort, ReviewerProgress, ReviewerRef, ReviewerSettled, RetireHow, StartHow,
} from "../../src/plugins/contracts/reviewer.ts";
import type { DoorRunAsync, ReviewerBoard } from "../../src/plugins/manifest.ts";
import { paneProgress } from "./progress.ts";
import { readPaneDialog } from "./reviewer-dialog.ts";
import {
  answerSeenDialog, boardOf, codeHostOf, filesIn, foldersIn, gateOf, herdrOf, holdingSeat,
  listedOf, mintOf, modifiedAt, nowOf, onClone, pullOf, readPane, repostEnvOf, reviewDiffOf,
  rootOf, sendPrompt, startReviewer,
} from "./port-m1.ts";
import type { Context, PromptFacts, Seat } from "./port-m1.ts";

/**
 * The statuses herdr shows for a reviewer between turns: idle or done. A pane shows `idle` between the steps of a turn too (a long test command, say), so neither ends a reviewer on one read: only once it has held for
 * {@link REVIEWER_ENDED_CONFIRM_MS} (A11-519). `unknown`, no agent detected in its pane, is not here: it is not known to be anything (`spareDecision`'s rule), so it is `working` for as long as it lasts, and only a pane herdr has
 * shown gone (`paneless`, which the listing marks) ends it, at once.
 */
const BETWEEN_TURNS_STATUSES: readonly string[] = ["idle", "done"];

/**
 * How long a reviewer must be read idle or done, with no other read between, before its turn is taken as over (A11-519): longer than a pause between the steps of a turn, and well inside the pool's fifteen-minute
 * retry (A11-485), so a reviewer that really ended still gets its prompt and its fresh start within a sweep or two.
 */
export const REVIEWER_ENDED_CONFIRM_MS = 3 * 60_000;

/** The status herdr shows for a reviewer waiting on a dialog (A11-221). */
const BLOCKED_STATUS = "blocked";

/** The door's exits a repost cannot cure: 2 (a malformed call), 3 (a second review at an equal patch) and 5 (the head moved). */
const FINAL_DOOR_EXITS: readonly number[] = [2, 3, 5];

/** How many changed paths a discard report names before it says how many more there were. */
const REPORTED_PATHS = 20;

/** What the reviewer a stalled one is continued with is told (HEY-260). */
export const CONTINUE_WORDS = "Continue the review of this head from where you stopped, in the same checkout. Run a long command so that it prints progress while it runs. Post your verdict through the door as you were first asked.";

/** How long a continue waits for the interrupted turn to stop, and how often it looks. */
const INTERRUPT_WAIT_MS = 10_000;

const INTERRUPT_LOOK_MS = 1000;

/** The host's checkouts by repository name (`host.json`'s `clones`), which carry no owner: a name is one of this org's repositories. */
type Clones = Readonly<Record<string, string>>;

/**
 * THE VERDICT FILE A REVIEWER WROTE FOR `head` (A11-83). The role file asks the reviewer to write its verdict to a file and post it through the door, and names no path, so the file is found by
 * what it says: the newest file, at the checkout's top or one folder down, whose first line is the verdict line for pull request `number` at `head` (`headMatches`, a prefix either way). Null
 * when there is none.
 */
export function verdictFileIn(tree: string, number: number, head: string, verdict: ReviewerBoard["verdict"]): string | null {
  let found: VerdictFile | null = null;
  for (const path of [...filesIn(tree), ...foldersIn(tree).flatMap(filesIn)]) found = newerOf(found, verdictFileOf(path, { number, head, verdict }));
  return found?.path ?? null;
}

/** The verdicts the door posts (`pr-review-verdict.sh`), each the word the parser reads. */
const DOOR_WORDS = ["convinced", "not-convinced", "needs-decision"] as const;

type DoorWord = (typeof DOOR_WORDS)[number];

/** A verdict file and when it was last written, in milliseconds. */
type VerdictFile = { path: string; at: number };

/** The verdict file at `path` for pull request `number` at `head`, read through `verdict`, or null when it is not one, or has been removed since it was listed (not a file to post). */
function verdictFileOf(path: string, { number, head, verdict }: { number: number; head: string; verdict: ReviewerBoard["verdict"] }): VerdictFile | null {
  const line = firstLineOfFile(path);
  if (line === null || !line.startsWith(`**Review of #${number} at `)) return null;
  const read = verdict.reviewVerdict(line);
  if (doorWordOf(read.verdict) === null || !verdict.headMatches(read.head, head)) return null;
  const at = modifiedAt(path);
  return at === null ? null : { path, at };
}

/** The newer of the verdict files `known` and `candidate`, either of which may be null: `known` when they are as new. */
function newerOf(known: VerdictFile | null, candidate: VerdictFile | null): VerdictFile | null {
  if (candidate === null) return known;
  return known === null || candidate.at > known.at ? candidate : known;
}

export async function liveReviewer(context: Context, { pr, head }: ReviewerRef): Promise<boolean> {
  const seat = seatOf(context, pr);
  return !("refusal" in seat) && boardOf(context).heads.get(seat.label) === head && ((await listedOf(context))?.some((agent) => agent.label === seat.label) ?? false);
}

/**
 * A START IN FLIGHT HOLDS ITS SEAT (A11-379). The loop runs between the steps of a start, so two sweeps, or a sweep and `ticket:review`, could start the same seat at once: a second start of a seat whose start has not settled is refused, which the pool
 * reads as "try on a later sweep". The seat leaves the set when its start ends, whatever it came to. A start that went ahead is a new turn, so the seat's idle time is forgotten (A11-519): what was read of its last reviewer
 * says nothing of this one. A refused start began none, and the old reviewer's time stands. `context` is the port's, `ref` the pull request and head, `brief` what the reviewer is told, and `how` which model it starts on.
 */
export async function startReviewerOnce(context: Context, ref: ReviewerRef, brief: ReviewBrief | undefined, how?: StartHow): ReturnType<ReviewerPort["start"]> {
  const seat = seatOf(context, ref.pr);
  if ("refusal" in seat) return seat;
  const doing = context.holding.get(seat.label);
  if (doing !== undefined) return { refusal: `no reviewer for ${ref.pr}: a reviewer for it is still ${doing}` };
  const started = await holdingSeat(context, seat.label, "starting", () => startReviewer(context, ref, { brief, seat, model: how?.fallback === true ? context.settings.fallbackModel : undefined }));
  if (!("refusal" in started)) forgetIdle(context, seat.label);
  return started;
}

export async function settledReviewer(context: Context, { pr, head }: ReviewerRef): Promise<ReviewerSettled> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat || boardOf(context).heads.get(seat.label) !== head) return "gone";
  const agents = await listedOf(context);
  // herdr did not say what is running, so the reviewer is working as far as anyone can tell: nothing is said of it on a guess.
  if (agents === null) return "working";
  const holders = agents.filter((agent) => agent.label === seat.label);
  if (holders.length === 0) return "gone";
  return endedOrWorking(context, `${seat.label}@${head}`, holders);
}

/**
 * Whether `holders`, the seat's listed agents, have ENDED, which is that they have really exited (A11-519): each is `paneless` (herdr has shown its pane gone) or between turns, and, unless all are paneless, the seat has been
 * read between turns, with no other read between, for {@link REVIEWER_ENDED_CONFIRM_MS}. Any other read (`working`, or `unknown` without `paneless`) is `working`, and clears the time `context` keeps under `key` (`label@head`).
 */
function endedOrWorking(context: Context, key: string, holders: readonly ListedAgent[]): ReviewerSettled {
  if (!holders.every((agent) => agent.paneless === true || BETWEEN_TURNS_STATUSES.includes(agent.status))) {
    context.idleSince.delete(key);
    return "working";
  }
  return holders.every((agent) => agent.paneless === true) || betweenTurnsForLong(context, key) ? "ended" : "working";
}

/** Whether the seat under `key` has been read between turns for {@link REVIEWER_ENDED_CONFIRM_MS}, counting from the first such read `context` keeps, which this read starts when there is none. */
function betweenTurnsForLong(context: Context, key: string): boolean {
  const now = nowOf(context);
  const since = context.idleSince.get(key) ?? now;
  context.idleSince.set(key, since);
  return now - since >= REVIEWER_ENDED_CONFIRM_MS;
}

/**
 * Looks at the pane of a seat's reviewer when herdr lists it `blocked` (A11-221, contract 1.6), and answers Codex's trust dialog for a repository the host file names (`answerDialog`). Any other dialog is `stuck`, with its
 * first line, and nothing is pressed. Null when the reviewer is not blocked (its pane is left unread) or its pane shows no dialog; `unread` when herdr cannot be asked or the pane cannot be read, which says nothing of a dialog.
 */
export async function unblockReviewer(context: Context, { pr, head }: ReviewerRef): Promise<ReviewerDialog | null> {
  const seat = seatOf(context, pr);
  const board = boardOf(context);
  if ("refusal" in seat || board.heads.get(seat.label) !== head) return null;
  const agents = await listedOf(context);
  if (agents === null) return { unread: `herdr did not list the ${board.session} session` };
  if (!agents.some((agent) => agent.label === seat.label && agent.status === BLOCKED_STATUS)) return null;
  const pane = await readPane(board, seat.label);
  if (typeof pane !== "string") return pane;
  const seen = readPaneDialog(pane, board.herdr.readDialogLines);
  return seen === null ? null : answerSeenDialog(context, { board, label: seat.label, head, seen });
}

export async function repostReviewerVerdict(context: Context, { pr, head }: ReviewerRef, file: string): Promise<RepostAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return { refusal: seat.refusal, final: true };
  const word = verdictWordOf(context, file, head);
  if (word === null) return { refusal: `the verdict file ${file} does not open with a verdict for ${head.slice(0, 8)}`, final: true };
  const tree = checkoutPathOf(context, seat.label);
  // The token first: the door posts as the reviewer App, and a token that is stale or missing is the failure this repost is for.
  const minted = await mintOf(context, tree);
  if (minted !== null) return { refusal: minted, final: false };
  return postThroughDoor(context, { seat, pr, word, file, tree });
}

export const checkoutPathOf = (context: Context, label: string): string => (context.seams.checkoutOf ?? gateOf(context).wake.reviewCheckoutPath)(label);

/** Posts the verdict `word` in `file` for the pull request `pr` through `context`'s reviewer door, run in the checkout `tree` as the reviewer of `seat`. */
async function postThroughDoor(context: Context, { seat, pr, word, file, tree }: { seat: Seat; pr: string; word: string; file: string; tree: string }): Promise<RepostAnswer> {
  const { wake, doorPath } = gateOf(context);
  try {
    await doorOf(context)(doorPath.reviewerDoorPath(), [String(seat.number), word, file], wake.reviewerEnvironment(seat.label, repostEnvOf(context, seat, pr), tree));
    return { posted: true };
  } catch (err) {
    const status = (err as { status?: number | null }).status ?? null;
    return { refusal: doorReason(err, status), final: status !== null && FINAL_DOOR_EXITS.includes(status) };
  }
}

const doorOf = (context: Context): DoorRunAsync => context.seams.door ?? gateOf(context).trust.runDoorAsync;

export async function repromptReviewer(context: Context, ref: ReviewerRef, brief: ReviewBrief | undefined): Promise<PromptAnswer> {
  const { pr } = ref;
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  if (context.holding.get(seat.label) === "retiring") return { refusal: `no reprompt for ${pr}: its reviewer is being retired` };
  const facts = await promptFactsOf(context, seat, ref);
  if ("refusal" in facts) return { refusal: `no reprompt for ${pr}: ${facts.refusal}` };
  const sent = await sendPrompt(context, seat, facts, ref, brief);
  if ("refusal" in sent) return { refusal: `no reprompt for ${pr}: ${sent.refusal}` };
  forgetIdle(context, seat.label);
  return { prompted: true };
}

/** What `seat`'s prompt for `ref` is written from, through `context`: the pull request as the code host last read it, and its own diff worked out now (A11-375); or why there is none. */
async function promptFactsOf(context: Context, seat: Seat, ref: ReviewerRef): Promise<PromptFacts | Readonly<{ refusal: string }>> {
  const state = codeHostOf(context).peekReviewState?.(ref.pr) ?? null;
  if (state === null) return { refusal: "the pull request could not be read" };
  const diff = await reviewDiffOf(context, seat, { view: state.view, head: ref.head });
  return "refusal" in diff ? diff : { state, diff };
}

export async function closeReviewer(context: Context, { pr, head }: ReviewerRef): Promise<CloseAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  // A start, a close or a retire in flight is asked again: its checkout and its workspace are still being made, or closed.
  if (context.holding.has(seat.label)) return { state: "busy" };
  return holdingSeat(context, seat.label, "closing", () => closeHeld(context, seat, { pr, head }));
}

async function closeHeld(context: Context, seat: Seat, { pr, head }: ReviewerRef): Promise<CloseAnswer> {
  const board = boardOf(context);
  if (board.heads.get(seat.label) !== head) return { refusal: `no close for ${pr}: ${seat.label} was not started for ${head}` };
  const agents = await listedOf(context);
  if (agents === null) return { refusal: `no close for ${pr}: herdr did not list the ${board.session} session` };
  const holders = agents.filter((agent) => agent.label === seat.label);
  if (holders.length === 0) return { state: "gone" };
  // A reviewer posts its verdict and then finishes its turn: closing it mid-turn would cut that turn off, so it waits for the next look.
  if (holders.some((agent) => agent.status === "working")) return { state: "busy" };
  // The checkout is kept: a head that moves re-points it, and the next reviewer for this seat uses it.
  return closeAll(context, pr, seat.label);
}

/**
 * What the pane of the reviewer for `pr` at `head` shows of its progress (HEY-260), read through `context`, or null when there is none to judge: no reviewer for the head, one whose pane is gone, one a call of the port holds, or one that is blocked, which is `unblock`'s.
 */
export async function progressOfReviewer(context: Context, { pr, head }: ReviewerRef): Promise<ReviewerProgress | null> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat || boardOf(context).heads.get(seat.label) !== head || context.holding.has(seat.label)) return null;
  const agents = await listedOf(context);
  if (agents === null) return { unread: `herdr did not list the ${boardOf(context).session} session` };
  const holders = agents.filter((agent) => agent.label === seat.label);
  return isJudged(holders) ? readProgress(context, seat.label, holders) : null;
}

/** Whether a seat's `holders` include a reviewer whose pane says something of its progress: not none, not gone, and not blocked. */
const isJudged = (holders: readonly ListedAgent[]): boolean => !holders.every((agent) => agent.paneless === true) && !holders.some((agent) => agent.status === BLOCKED_STATUS);

/** The progress the pane of the seat `label` shows through `context`, marked idle when all its `holders` are between turns. */
async function readProgress(context: Context, label: string, holders: readonly ListedAgent[]): Promise<ReviewerProgress> {
  const pane = await readPane(boardOf(context), label);
  if (typeof pane !== "string") return pane;
  const idle = holders.every((agent) => BETWEEN_TURNS_STATUSES.includes(agent.status));
  return { ...paneProgress(pane), ...(idle ? { idle: true as const } : {}) };
}

/** Interrupts the turn of the reviewer for `pr` at `head`, when herdr says it is working, and tells it to continue (HEY-260), through `context`. */
export async function nudgeReviewer(context: Context, { pr, head }: ReviewerRef): Promise<PromptAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  if (boardOf(context).heads.get(seat.label) !== head) return { refusal: `no continue for ${pr}: ${seat.label} was not started for ${head}` };
  const doing = context.holding.get(seat.label);
  if (doing !== undefined) return { refusal: `no continue for ${pr}: a reviewer for it is still ${doing}` };
  return holdingSeat(context, seat.label, "continuing", () => continueHeld(context, seat, pr));
}

async function continueHeld(context: Context, seat: Seat, pr: string): Promise<PromptAnswer> {
  const working = await isSeatWorking(context, seat.label);
  if (working === null) return { refusal: `no continue for ${pr}: herdr did not list the ${boardOf(context).session} session` };
  const failed = await interruptAndPrompt(context, seat.label, working ? "interrupts" : "prompts");
  if (failed !== null) return { refusal: `no continue for ${pr}: ${failed}` };
  forgetIdle(context, seat.label);
  return { prompted: true };
}

/** Sends the seat `label`, through `context`, an Escape when `turn` is `interrupts`, then the continue message: null, or why herdr would not take one. */
function interruptAndPrompt(context: Context, label: string, turn: "interrupts" | "prompts"): Promise<string | null> {
  return interruptThenPrompt(context, label, turn).then(() => null, (err: unknown) => boardOf(context).herdr.firstLine(err));
}

async function interruptThenPrompt(context: Context, label: string, turn: "interrupts" | "prompts"): Promise<void> {
  if (turn === "interrupts") await interrupt(context, label);
  await toAgent(context, label, ["prompt", CONTINUE_WORDS]);
}

/** Interrupts the turn of the seat `label` through `context`, and waits for it to stop. */
async function interrupt(context: Context, label: string): Promise<void> {
  await toAgent(context, label, ["send-keys", "esc"]);
  await turnStopped(context, label);
}

/** Sends keys or words to the seat `label`'s agent through `context`, as herdr's `agent` `verb` with `what`. */
function toAgent(context: Context, label: string, [verb, what]: readonly [string, string]): Promise<string> {
  const { session, runAsync, herdr } = boardOf(context);
  return runAsync(["--session", session, "agent", verb, herdr.agentName(label), what]);
}

/** Waits, up to {@link INTERRUPT_WAIT_MS}, for herdr to stop saying, through `context`, that the seat `label` is working. A turn that goes on is prompted all the same: Codex queues the message. */
async function turnStopped(context: Context, label: string): Promise<void> {
  const sleep = context.seams.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let waited = 0; waited < INTERRUPT_WAIT_MS; waited += INTERRUPT_LOOK_MS) {
    await sleep(INTERRUPT_LOOK_MS);
    if (await isSeatWorking(context, label) === false) return;
  }
}

/** Whether herdr, asked through `context`, says the seat `label` is working, or null when it lists nothing it can read. */
async function isSeatWorking(context: Context, label: string): Promise<boolean | null> {
  return (await listedOf(context))?.some((agent) => agent.label === label && agent.status === "working") ?? null;
}

export async function retireReviewer(context: Context, pr: string, how?: RetireHow): Promise<RetireAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  const doing = context.holding.get(seat.label);
  if (doing !== undefined) return { refusal: `no retire for ${pr}: a reviewer for it is still ${doing}, and is retired once it is not` };
  forgetIdle(context, seat.label);
  return holdingSeat(context, seat.label, "retiring", () => retireHeld(context, seat, { pr, stalled: how?.stalled === true }));
}

/** The reviewer's seat for a pull request: `reviewer-<n>` in the primary, `reviewer-<key>-<n>` elsewhere, or a refusal naming why it has none. */
export function seatOf(context: Context, url: string): Seat | { refusal: string } {
  const pull = pullOf(url);
  if (pull === null) return { refusal: `no reviewer for ${url}: it is not a pull request url` };
  const key = repoKeyOf(context, pull.repository);
  const { attribution } = boardOf(context);
  if (key !== null) return { label: attribution.reviewerSeat({ repoKey: key, number: pull.number }), number: pull.number, key };
  const { config, identity } = gateOf(context);
  const cloned = clonedSeatOf(pull.repository, { owner: identity.REPO.split("/")[0], clones: boardOf(context).clones, codes: config.homeProjectDeclaration().code, keys: cloneKeysOf(context) });
  if (cloned === null) return { refusal: `no reviewer for ${url}: ${pull.repository} is not a repository the project declares (\`code\` in .agent-org/project.json) and the host does not clone it (\`clones\` in host.json)` };
  if ("refusal" in cloned) return { refusal: `no reviewer for ${url}: ${cloned.refusal}` };
  return { label: attribution.reviewerSeat({ repoKey: cloned.key, number: pull.number }), number: pull.number, key: cloned.key, repository: pull.repository, clone: cloned.clone };
}

/**
 * The seat key and checkout of a repository the host clones and the project does not declare (PURE). Its key is `keys`' for its clone's name (`cloneKeys`: made from the name, so a dotted name such as
 * `a11ign.github.io` has one, and distinct from every other clone's and every declared key); its owner must be `owner`, the primary's, since `clones` carries names only. Null for a repository that is
 * none of these. A clone named as a declared key is that declared repository's checkout (`clones` is by key), not a clone of a repository of that name, so it is refused.
 */
export function clonedSeatOf(repository: string, { owner, clones, codes, keys }: { owner: string; clones: Clones; codes: readonly { key: string; repo: string }[]; keys: ReadonlyMap<string, string> }): { key: string; clone: string } | { refusal: string } | null {
  const [repoOwner, name] = repository.split("/");
  if (repoOwner !== owner || !Object.hasOwn(clones, name)) return null;
  const clash = codes.find((code) => code.key === name);
  if (clash !== undefined) return { refusal: `the project declares \`${name}\` as the key of ${clash.repo}, so the host's clone \`${name}\` is that repository's checkout and not ${repository}'s` };
  return { key: keys.get(name)!, clone: clones[name] };
}

/** The key of a repository the project declares: `""` for the primary's, `null` for one it does not declare. */
function repoKeyOf(context: Context, repository: string): string | null {
  const { config, identity } = gateOf(context);
  if (repository === identity.REPO) return "";
  return config.homeProjectDeclaration().code.find((code) => code.repo === repository)?.key ?? null;
}

/** Forgets when the seat `label`'s reviewer was first read between turns, for every head, in `context`: a prompt sent or a start made begins a new turn (A11-519). */
function forgetIdle(context: Context, label: string): void {
  for (const key of [...context.idleSince.keys()]) if (key.startsWith(`${label}@`)) context.idleSince.delete(key);
}

async function retireHeld(context: Context, seat: Seat, { pr, stalled }: Readonly<{ pr: string; stalled: boolean }>): Promise<RetireAnswer> {
  const board = boardOf(context);
  const agents = await listedOf(context);
  if (agents === null) return { refusal: `no retire for ${pr}: herdr did not list the ${board.session} session` };
  const holders = agents.filter((agent) => agent.label === seat.label);
  if (!stalled && holders.some((agent) => agent.status === "working")) return { refusal: `no retire for ${pr}: ${seat.label} is still working, and is retired once it is not` };
  // The workspaces first, since nothing may be reading the tree when it goes; the checkout only once every workspace under the label has closed.
  if (holders.length > 0) {
    const closed = await closeAll(context, pr, seat.label);
    if ("refusal" in closed) return closed;
  }
  const path = gateOf(context).wake.reviewCheckoutPath(seat.label);
  const uncommitted = await uncommittedOf(context, path);
  if ("refusal" in uncommitted) return { refusal: `no retire for ${pr}: ${uncommitted.refusal}` };
  const head = board.heads.get(seat.label) ?? "an unrecorded head";
  const left = await onClone(context, seat, () => removeCheckoutOf(context)({ pr: seat.number, session: seat.label, key: seat.key, ...rootOf(seat) }));
  if (left !== null) return { refusal: `no retire for ${pr}: ${left}` };
  board.heads.delete(seat.label);
  forgetTrustAnswers(context, seat.label);
  // The discard is reported only once it has happened: a removal that fails keeps the tree and says nothing was discarded.
  return { retired: true, report: discardReport({ label: seat.label, pr, head, path, paths: uncommitted.paths }) };
}

const removeCheckoutOf = (context: Context) => context.seams.removeCheckout ?? gateOf(context).wake.removeReviewCheckoutAsync;

/** Closes every workspace under a seat's label, as the gate's teardown does; a refusal names what would not close. */
async function closeAll(context: Context, pr: string, label: string): Promise<Readonly<{ state: "closed" }> | Readonly<{ refusal: string }>> {
  const problems: string[] = [];
  const closed = await gateOf(context).wake.closeReviewerAsync(label, { run: herdrOf(context), warn: (line) => problems.push(line) });
  return closed ? { state: "closed" } : { refusal: `no close for ${pr}: ${problems.join(" ") || `${label} would not close`}` };
}

/** Forgets how often a trust dialog was answered for the seat `label`, in `context`: the reviewer started after a retire has its own (HEY-5). */
function forgetTrustAnswers(context: Context, label: string): void {
  for (const key of [...context.trustAnswers.keys()]) if (key.startsWith(`${label}@`)) context.trustAnswers.delete(key);
}

/** The uncommitted paths in a checkout, none when it is gone. A `status` that fails is a refusal: a tree that could not be read is kept, never removed. */
async function uncommittedOf(context: Context, path: string): Promise<{ paths: string[] } | { refusal: string }> {
  if (!existsOf(context)(path)) return { paths: [] };
  return readUncommittedPaths(context, path);
}

const existsOf = (context: Context) => context.seams.exists ?? existsSync;

/** The uncommitted paths in the checkout at `path`, asked through `context`, or the refusal when `status` fails. */
async function readUncommittedPaths(context: Context, path: string): Promise<{ paths: string[] } | { refusal: string }> {
  try {
    return { paths: await uncommittedPathsOf(context)(path) };
  } catch (err) {
    return { refusal: `the changes in ${path} could not be read, so it is kept (${boardOf(context).herdr.firstLine(err)})` };
  }
}

const uncommittedPathsOf = (context: Context) => context.seams.uncommittedPaths ?? gateOf(context).wake.uncommittedPathsOfAsync;

/**
 * The log line a retire writes for the uncommitted changes its checkout is removed with: the first {@link REPORTED_PATHS} paths, then how many more there were. Null when there were none.
 */
function discardReport({ label, pr, head, path, paths }: { label: string; pr: string; head: string; path: string; paths: readonly string[] }): string | null {
  if (paths.length === 0) return null;
  const shown = paths.slice(0, REPORTED_PATHS).join(", ");
  const more = paths.length > REPORTED_PATHS ? ` and ${paths.length - REPORTED_PATHS} more` : "";
  return `reviewer teardown: ${label} for ${pr} at ${head} had ${paths.length} uncommitted change(s) in ${path}, discarded with the checkout: ${shown}${more}`;
}

export async function listedPullUrls(context: Context): Promise<string[]> {
  return ((await listedOf(context)) ?? []).flatMap((agent) => {
    const instance = boardOf(context).attribution.reviewerInstance(agent.label);
    const repository = instance === null ? null : repositoryOfKey(context, instance.key);
    return instance === null || repository === null ? [] : [`https://github.com/${repository}/pull/${instance.number}`];
  });
}

/** The repository a key names: the reverse of {@link repoKeyOf} and {@link clonedSeatOf}, and `null` for a key neither the project declares nor the host clones. The clone's name is the repository's real name. */
function repositoryOfKey(context: Context, key: string): string | null {
  const { config, identity } = gateOf(context);
  if (key === "") return identity.REPO;
  const declared = config.homeProjectDeclaration().code.find((code) => code.key === key)?.repo;
  if (declared !== undefined) return declared;
  const cloned = [...cloneKeysOf(context)].find(([, cloneKey]) => cloneKey === key)?.[0];
  return cloned === undefined ? null : `${identity.REPO.split("/")[0]}/${cloned}`;
}

/** The reviewer key of each of the host's clones, by the clone's name: made from the name, and distinct from the project's declared keys (A11-259). */
function cloneKeysOf(context: Context): ReadonlyMap<string, string> {
  const { clones, attribution } = boardOf(context);
  return attribution.cloneKeys(clones, gateOf(context).config.homeProjectDeclaration().code.map((code) => code.key));
}

/** The verdict word of a verdict file whose opener is a verdict for `head`, and null for any other file (A11-83). */
function verdictWordOf(context: Context, file: string, head: string): DoorWord | null {
  const line = firstLineOfFile(file);
  if (line === null) return null;
  const { verdict } = boardOf(context);
  const read = verdict.reviewVerdict(line);
  return verdict.headMatches(read.head, head) ? doorWordOf(read.verdict) : null;
}

/** `verdict` as the door's word, or null when the door posts no such verdict. */
const doorWordOf = (verdict: string): DoorWord | null => DOOR_WORDS.find((word) => word === verdict) ?? null;

/** The first line of a file, read from its first 512 bytes, or null when it cannot be read. */
function firstLineOfFile(path: string): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    return firstLineOfDescriptor(fd);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The first line of the open file `fd`, read from its first 512 bytes. */
function firstLineOfDescriptor(fd: number): string {
  const buffer = Buffer.alloc(512);
  return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8").split("\n", 1)[0];
}

/** The door's last line for a failed post, without its prefix: the reason the verdict is not on the pull request (A11-83). */
function doorReason(err: unknown, status: number | null): string {
  const lines = String((err as { stderr?: unknown }).stderr ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const last = lines.at(-1);
  return last === undefined ? `the verdict door exited ${status ?? "without a status"}` : last.replace(/^pr-review-verdict: (NOT POSTED\. )?/, "");
}
