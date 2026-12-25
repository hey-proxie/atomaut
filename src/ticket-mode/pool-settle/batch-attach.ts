// @ts-check

/** The attach of a batch's plans: each member's plan, its hand-back or fresh planner, and the order and placement of its tickets. */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { join } from "node:path";
import { forgetRun, log, messageOf, runMembers, runPlace, updateEach, isSameRun } from "../pool/pool-state.ts";
import { ORDER_FILE, PLAN_DIR, QUESTION_FILE } from "../worker-files/worker-files.ts";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import type { FormatRefusal } from "../pool-ticket-text/pool-plan-send-back.ts";
import { sendBack, toSendBack } from "../pool-ticket-text/pool-plan-send-back.ts";
import { batchPlanDone, finish, park } from "../queue/queue-transitions.ts";
import type { RunRecord } from "../queue/queue-transitions/run-endings.ts";
import { QUESTION_CHARS } from "./pool-outcome.ts";
import { escalationItem, escalationReason, questionEscalation, questionText } from "../decisions/escalation.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { copyRefusedPlan, freshPlannerLeft, requeueFreshPlanner } from "./pool-replan-once.ts";
import { cloneRefusal, mergeWaits, parseOrder, unknownRepos } from "../plan-claims/batch-order.ts";
import type { HostRepository } from "../../plugins/contracts/code-host.types.ts";
import { cloneOnDemand, organisationOf } from "../pool-prepare/pool-org-repos.ts";
import { namedIn } from "../worktree-ready/org-repos.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { sentBackRefusal, checksFor, planFiles } from "./plan-file-checks.ts";
import { roundEndsAt, recordedRound, reportedUnread, appendOutcomes } from "./round-records.ts";
import { end } from "./run-end.ts";
import { entryOf, waitingToRetry, attachFailed, endsWhenUnsent, replanThen, attachFiles, canSendBack } from "./plan-attach.ts";
import type { GivenUp, HandBack, HandedBackOutcome } from "./plan-attach.ts";
import type { Order } from "../plan-claims/batch-order.types.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/**
 * Attach each plan a batch's run left to its own ticket, and queue that ticket again to be worked. A ticket the run asked a question about is handed back to a person and parked (A11-171): the run keeps its workspace and
 * pane, which the person answers it in, and the tickets that were planned leave the batch. A ticket it wrote nothing for, or whose plan was refused, gets one fresh planning run of its own first (A11-492), and is handed back
 * only once its ticket has used that. The workspace is closed only when no ticket was handed back. The batch's order is recorded in the tracker first, so no ticket of the batch starts before its blockers are there to be
 * read. A person's answer settles the tickets still in the batch the same way, when the run writes `planned` again.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * A run that asked a person something stays open for the answer: its agent was told a person may answer it there. A ticket given a fresh planner asks nobody.
 * @param ctx the pool the run is on
 * @param entry the batch run
 */
export async function attachBatch(ctx: PoolContext, entry: Entry): Promise<void> {
  const { attaching } = ctx;
  const { name } = runPlace(ctx, entry);
  if (attaching.has(name) || waitingToRetry(ctx, name)) return;
  attaching.add(name);
  await attachHeld(ctx, entry, name);
}

async function attachHeld(ctx: PoolContext, entry: Entry, name: string): Promise<void> {
  const members = runMembers(ctx, entry);
  const handedBack = new Map<string, HandBack>();
  const attached = new Set<string>();
  try {
    await attachMembers(ctx, entry, { name, members, handedBack, attached });
  } catch (err) {
    batchAttachFailed(ctx, entry, { err, members, handedBack, attached });
  } finally {
    ctx.attaching.delete(name);
  }
}

async function attachMembers(ctx: PoolContext, entry: Entry, { name, members, handedBack, attached }: Readonly<{ name: string; members: readonly Entry[]; handedBack: Map<string, HandBack>; attached: Set<string> }>): Promise<void> {
  const planDir = join(runPlace(ctx, entry).dir, PLAN_DIR);
  if (await sendBackIfAsked({ ctx, entry, members, planDir })) return;
  for (const { ticket: { key } } of members) {
    await planOne({ ctx, key, planDir, attached, handedBack });
  }
  const order = await recordOrder(ctx, planDir, members.map(({ ticket }) => ticket.key));
  const { refused: misplaced, placed } = await placeUncloned(ctx, order);
  const still = members.filter((member) => isSameRun(ctx, member));
  if (still.length === 0) return;
  endMembers(ctx, entry, { name, members, still, planDir, handedBack, misplaced, placed, order });
}

/** The members and the pass of a batch run, as the pass ends them. */
type Settling = Readonly<{ name: string; members: readonly Entry[]; still: readonly Entry[]; planDir: string; handedBack: ReadonlyMap<string, HandBack>; misplaced: ReadonlyMap<string, string>; placed: ReadonlyMap<string, string>; order: Order }>;

function endMembers(ctx: PoolContext, entry: Entry, settling: Settling): void {
  const fresh = freshPlanners(ctx, { still: settling.still, planDir: settling.planDir, replans: (key) => settling.handedBack.get(key)?.replan === true });
  const parks = entry.workspace !== undefined && settling.still.some(({ ticket: { key } }) => settling.handedBack.has(key) && !fresh.has(key));
  if (entry.workspace && !parks) closeWorkspaceLater(ctx, entry.workspace);
  forgetRun(ctx, settling.name);
  const id = entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace);
  const ends = roundEndsAt(ctx, entry, { members: settling.members, outcomeOf: (key) => (fresh.has(key) ? "replaced" : settling.handedBack.get(key)?.outcome.kind ?? (settling.misplaced.has(key) ? "needs-human" : "planned")) });
  updateEach(ctx, settling.still, (queue, key) => batchMemberEnded(queue, key, { ctx, settling, fresh, parks, id, ends }));
  appendOutcomes(ctx, new Map([...ends].filter(([key]) => settling.still.some((member) => member.ticket.key === key))));
  if (settling.still.some(({ ticket: { key } }) => (!settling.handedBack.has(key) && !settling.misplaced.has(key)) || fresh.has(key))) ctx.wake.run();
}

function batchMemberEnded(queue: Queue, key: string, { ctx, settling, fresh, parks, id, ends }: Readonly<{ ctx: PoolContext; settling: Settling; fresh: ReadonlyMap<string, readonly string[]>; parks: boolean; id: string | undefined; ends: ReadonlyMap<string, RoundEnd> }>): Queue {
  const { now } = ctx;
  const handBack = settling.handedBack.get(key);
  const refused = settling.misplaced.get(key);
  const reported = reportedUnread(queue, { ends, key, at: now() });
  if (handBack !== undefined) return handBackMember(reported, key, { outcome: handBack.outcome, fresh: fresh.get(key), parks, at: now(), record: memberRecord(id, ends, key) });
  if (refused !== undefined) return finish(batchPlanDone(reported, key, { repo: null, waitMerged: [], now: now() }), key, { outcome: { kind: "needs-human", reason: refused }, now: now(), record: recordedRound(ends, key) });
  const place = settling.order.get(key);
  return batchPlanDone(reported, key, { repo: settling.placed.get(key) ?? place?.repo ?? null, waitMerged: mergeWaits(place), now: now() });
}

/**
 * Sends the batch run back to its planner when a member's plan is refused for a reason the planner can fix, and returns whether the run ended there.
 * A member whose plan the board refuses for a reason the planner can fix sends the whole run back before any member is attached, so the planner's next `planned` does not attach a plan twice.
 * It is awaited inside the `attaching` hold, as in attachPlan, and a send herdr refused that ends the run goes on to the attach, which hands each refused member to a person.
 * @param asked the batch run and its members
 * @param asked.ctx the pool the run is on
 * @param asked.entry the batch run
 * @param asked.members the members of the batch
 * @param asked.planDir the plan folder of the batch
 */
async function sendBackIfAsked({ ctx, entry, members, planDir }: Readonly<{ ctx: PoolContext; entry: Entry; members: readonly Entry[]; planDir: string }>): Promise<boolean> {
  const back = canSendBack(entry) ? toSendBack(ctx, entry, members.flatMap((member) => formatRefusalIn(ctx, member, join(planDir, member.ticket.key)) ?? [])) : [];
  return back.length > 0 && ((await sendBack(ctx, entry, back)) === null || !endsWhenUnsent(back));
}

async function planOne({ ctx, key, planDir, attached, handedBack }: { ctx: PoolContext; key: string; planDir: string; attached: Set<string>; handedBack: Map<string, HandBack>; }): Promise<void> {
  const handBack = await planOneOfBatch(ctx, key, join(planDir, key));
  if (handBack === null) attached.add(key);
  else handedBack.set(key, handBack);
}

/** What a batch's attach that threw `err` leaves: the run's `members`, and those `handedBack` or `attached` in the pass that threw. */
type BatchFailure = Readonly<{ err: unknown; members: readonly Entry[]; handedBack: ReadonlyMap<string, HandBack>; attached: ReadonlySet<string> }>;

/**
 * The attach of the batch run `entry` of the pool `ctx` threw as `failure` says: tried again later, as {@link attachFailed} decides, or given up ({@link giveUpBatch}). A member that is a person's gets no fresh planner: one
 * handed back for a person's reason in the pass that threw, such as its question, and one the pass never reached whose folder holds a question or a plan that states a conflict with a person's decision. A run stopped
 * meanwhile is left as it is.
 */
function batchAttachFailed(ctx: PoolContext, entry: Entry, failure: BatchFailure): void {
  const still = failure.members.filter((member) => isSameRun(ctx, member));
  if (still.length === 0) return;
  const planDir = join(runPlace(ctx, entry).dir, PLAN_DIR);
  const unread = (member: Entry): boolean => !failure.handedBack.has(member.ticket.key) && !failure.attached.has(member.ticket.key);
  const people = new Set(still.filter((member) => unread(member) && asksPerson(ctx, member, join(planDir, member.ticket.key))).map(({ ticket }) => ticket.key));
  const ofPerson = (key: string): boolean => people.has(key) || (failure.handedBack.has(key) && failure.handedBack.get(key)?.replan !== true);
  const giveUp = (given: GivenUp): void => giveUpBatch(ctx, entry, { still, attached: failure.attached, ofPerson, given });
  attachFailed(ctx, still[0], { err: failure.err, failed: "the plans could not be attached", files: `their files are in ${join(runPlace(ctx, entry).dir, PLAN_DIR)}`, giveUp });
}

/**
 * Whether batch member `member`'s folder `dir`, read by the pool `ctx`, is a person's: it holds a question, or a plan that states a conflict with a person's decision (A11-492). A folder the board cannot read says
 * neither: its member gets a fresh planner, whose brief names the failure.
 */
function asksPerson(ctx: PoolContext, member: Entry, dir: string): boolean {
  try {
    return holdsPersonsWord(ctx, member, dir);
  } catch {
    return false;
  }
}

/** {@link asksPerson}, throwing what reading the folder `dir` of `member` throws in the pool `ctx`. */
function holdsPersonsWord(ctx: PoolContext, member: Entry, dir: string): boolean {
  if (existsSync(join(dir, QUESTION_FILE))) return true;
  if (!holdsPlan(dir)) return false;
  const { key } = member.ticket;
  const found = planFiles(dir, checksFor(runPlace(ctx, member).dir, key, { given: member.findingsGiven, read: member.briefedAgainst, ticket: member.ticket, closed: closedWorkOf(ticketDir(ctx.settings, key)) }));
  return "refusal" in found && found.contradicts === true;
}

/** Which batch members get a fresh planning run: those of `still` that `replans` names, whose folders are under `planDir`. */
type FreshChoice = Readonly<{ still: readonly Entry[]; planDir: string; replans: (key: string) => boolean }>;

/** The fresh planning runs the pool `ctx` gives the members `choice` names (A11-492), each that has its fresh planner left: the copies of its plan, from its own folder, by its ticket's key. */
function freshPlanners(ctx: PoolContext, choice: FreshChoice): Map<string, string[]> {
  const fresh = new Map<string, string[]>();
  const chosen = (member: Entry): boolean => choice.replans(member.ticket.key) && freshPlannerLeft(entryOf(ctx, member.ticket.key) ?? member);
  for (const member of choice.still.filter(chosen)) {
    fresh.set(member.ticket.key, copyRefusedPlan(ctx, member.ticket.key, join(choice.planDir, member.ticket.key)));
    log(`${member.ticket.key}: its batch's planning run left no plan the board could attach, so a fresh planning run of its own is queued, once, instead of parking it for a person`);
  }
  return fresh;
}

/**
 * How a batch member is handed back: on its `outcome`, at `at`, with the run's `record`, parked when the run `parks`; with `fresh`, the copies of its plan, it is queued again at once as a fresh planning run of its own,
 * briefed with the outcome's reason and keeping the round's record, with no hand-back logged (A11-492).
 */
type MemberHandBack = Readonly<{ outcome: HandedBackOutcome; fresh?: readonly string[]; parks: boolean; at: number; record: RunRecord | undefined }>;

/** What a batch member handed back records of the run's round: the run's Claude session `id`, when herdr reported one, and its share of the round's `ends` for ticket `key`. PURE. */
const memberRecord = (id: string | undefined, ends: ReadonlyMap<string, RoundEnd>, key: string): MemberHandBack["record"] => ({ ...(id === undefined ? {} : { session: id }), ...recordedRound(ends, key) });

/** `queue` with batch member `key` handed back as `handBack` says. PURE. */
function handBackMember(queue: Queue, key: string, handBack: MemberHandBack): Queue {
  const { outcome, fresh, parks, at, record } = handBack;
  if (fresh === undefined) return (parks ? park : finish)(queue, key, { outcome, now: at, record });
  return requeueFreshPlanner(replace(queue, key, (each) => (record?.outcomeRun === undefined ? each : { ...each, outcomeRun: record.outcomeRun })), key, { copies: fresh, refusal: outcome.reason, at });
}

/** What a batch's given-up attach settles: the members `still` in the run, those `attached` in the pass that failed, which of them were handed back for a person's reason (`ofPerson`), and why it was `given` up. */
type BatchGivenUp = Readonly<{ still: readonly Entry[]; attached: ReadonlySet<string>; ofPerson: (key: string) => boolean; given: GivenUp }>;

/**
 * The attach of the batch run `entry` of the pool `ctx` was given up as `givenUp` says (A11-492): each member not attached in the pass that failed gets one fresh planning run of its own, briefed with why, unless its ticket
 * has used that or it is a person's; the rest are handed to a person, as the whole batch was before. A member attached in that pass is handed back too: the batch's order was never recorded, so it may not start.
 */
function giveUpBatch(ctx: PoolContext, entry: Entry, givenUp: BatchGivenUp): void {
  const { still, attached, ofPerson, given } = givenUp;
  const fresh = freshPlanners(ctx, { still, planDir: join(runPlace(ctx, entry).dir, PLAN_DIR), replans: (key) => !attached.has(key) && !ofPerson(key) });
  if (fresh.size === 0) return end(ctx, entry, { kind: "needs-human", reason: given.reason });
  const parks = entry.workspace !== undefined && still.some(({ ticket: { key } }) => !fresh.has(key));
  if (entry.workspace && !parks) closeWorkspaceLater(ctx, entry.workspace);
  settleGivenUp(ctx, entry, { ...givenUp, fresh, parks });
}

/** The members of a batch whose attach was given up, settled as {@link giveUpBatch} decided: `fresh` are the members given a fresh planner, and the run `parks` when any member is left to a person. */
type GivenUpSettling = BatchGivenUp & Readonly<{ fresh: ReadonlyMap<string, readonly string[]>; parks: boolean }>;

/** Record in the pool `ctx` how each member of the batch run `entry` ends, as `settling` says, with the round each ends, and ask for a pass: a member given a fresh planner is a start to decide. */
function settleGivenUp(ctx: PoolContext, entry: Entry, settling: GivenUpSettling): void {
  const id = entry.workspace === undefined ? undefined : ctx.claudeSessions.get(entry.workspace);
  const ends = roundEndsAt(ctx, entry, { members: settling.still, outcomeOf: (key) => (settling.fresh.has(key) ? "replaced" : "needs-human") });
  forgetRun(ctx, runPlace(ctx, entry).name);
  const at = ctx.now();
  updateEach(ctx, settling.still, (queue, key) => givenUpMember(reportedUnread(queue, { ends, key, at }), key, { ...settling, at, record: memberRecord(id, ends, key) }));
  appendOutcomes(ctx, ends);
  ctx.wake.run();
}

/** How one batch member ends once its batch's attach was given up, at `at` and with the run's `record` for it. */
type GivenUpMember = GivenUpSettling & Readonly<{ at: number; record: MemberHandBack["record"] }>;

/** `queue` with batch member `key` settled as `member` says: handed back, with a fresh planner when it has one ({@link giveUpBatch}). PURE. */
function givenUpMember(queue: Queue, key: string, member: GivenUpMember): Queue {
  const { given, fresh, parks, at, record } = member;
  const outcome: HandedBackOutcome = { kind: "needs-human", reason: fresh.has(key) ? given.why : given.reason };
  return handBackMember(queue, key, { outcome, fresh: fresh.get(key), parks, at, record });
}

/** What the board did with the repositories a batch's planner named that this machine holds no clone of (A11-355): the tickets it gave none, with why, and the key the host file holds the clone of each other under. */
type Placing = Readonly<{ refused: ReadonlyMap<string, string>; placed: ReadonlyMap<string, string> }>;

/**
 * The repositories of `order` that are no clone of this machine, cloned when they are the organisation's (`cloneOnDemand`) and so no longer unknown: the plan keeps the repository, under the key the host file holds the clone by (a repository
 * the host holds under another name, such as `main-app` for `web`, is stored under that). A repository that is not the organisation's, or that could not be cloned, is refused by `unknownRepos` and `cloneRefusal`.
 * @param ctx the pool the run is on
 * @param order the batch's order: each ticket with the repository its planner named
 */
async function placeUncloned(ctx: PoolContext, order: Order): Promise<Placing> {
  const unknown = unknownRepos(order, Object.keys(ctx.settings.clones));
  const organisation = unknown.size === 0 ? null : await organisationOf(ctx);
  if (organisation === null || "unreadable" in organisation) return { refused: unknown, placed: new Map() };
  const refused = new Map(unknown);
  const placed = new Map<string, string>();
  for (const key of unknown.keys()) {
    const named = namedIn(order.get(key)?.repo ?? "", { live: organisation.repositories, clones: ctx.settings.clones, codeHost: ctx.codeHost });
    if (named !== null) await placeNamed(ctx, { key, named, refused, placed });
  }
  return { refused, placed };
}

/** Whether a batch member's folder `dir` holds plan files and no question: what {@link planOneOfBatch} hands to {@link attachFiles}. */
const holdsPlan = (dir: string): boolean => existsSync(dir) && lstatSync(dir).isDirectory() && !existsSync(join(dir, QUESTION_FILE)) && readdirSync(dir).length > 0;

async function placeNamed(ctx: PoolContext, { key, named, refused, placed }: Readonly<{ key: string; named: HostRepository; refused: Map<string, string>; placed: Map<string, string> }>): Promise<void> {
  try {
    refused.delete(key);
    placed.set(key, await cloneOnDemand(ctx, named));
  } catch (err) {
    refused.set(key, cloneRefusal(key, named.fullName, messageOf(err).split("\n")[0]));
  }
}

/**
 * The refusal of batch member `member`'s plan in its plan folder `dir` that its planner can fix (A11-288, A11-484), or null when the folder holds a question, nothing, a plan the board takes, or one refused for a
 * reason that is not the planner's. Only a folder {@link planOneOfBatch} would hand to {@link attachFiles} is read.
 * @param ctx the pool the run is on
 * @param member the batch member whose plan is read
 * @param dir the member's plan folder
 */
function formatRefusalIn(ctx: PoolContext, member: Entry, dir: string): FormatRefusal | null {
  if (!holdsPlan(dir)) return null;
  const { key } = member.ticket;
  const found = planFiles(dir, checksFor(runPlace(ctx, member).dir, key, { given: member.findingsGiven, read: member.briefedAgainst, ticket: member.ticket, closed: closedWorkOf(ticketDir(ctx.settings, key)) }));
  return "refusal" in found ? sentBackRefusal(member, found) : null;
}

/**
 * Attach one batch ticket's plan from its folder, `dir`. Null once it is attached, or else how the ticket is handed back. The
 * unattended run made the folder and everything in it, so a link is never followed: it could point the board at a secret, which the board
 * would then upload or show.
 * A question names the item of the escalation list it is for, and one that names none got past the stop hook's bound and is marked, so it is seen and counted.
 * @param ctx the pool the run is on
 * @param key the batch member's ticket key
 * @param dir the member's folder under the plan folder
 */
async function planOneOfBatch(ctx: PoolContext, key: string, dir: string): Promise<HandBack | null> {
  const nothing = replanThen(`the planning run wrote nothing for ${key}: no plan and no ${QUESTION_FILE} in ${dir}`);
  if (!existsSync(dir)) return nothing;
  if (!lstatSync(dir).isDirectory()) return replanThen(`the planner left ${dir}, which is not a plain folder`);
  const question = join(dir, QUESTION_FILE);
  if (existsSync(question)) return questionHandBack(question);
  return readdirSync(dir).length === 0 ? nothing : attachFiles(ctx, key, dir);
}

function questionHandBack(question: string): HandBack {
  if (!lstatSync(question).isFile()) return replanThen(`the planner left ${question}, which is not a plain file`);
  const asked = readFileSync(question, "utf8");
  const item = escalationItem(questionEscalation(asked));
  return { outcome: { kind: "needs-human", reason: escalationReason(item?.id, `the planner needs a person: ${questionText(asked).slice(0, QUESTION_CHARS)}`), ...(item === undefined ? {} : { escalation: item.id }) } };
}

/**
 * The tickets the batch's run has a folder for under `planDir` that are on the board: those it was planned with, including the ones planned and gone from the batch since.
 * A folder that is no ticket of the board's is nothing the order may name.
 * @param ctx the pool the run is on
 * @param planDir the batch's plan folder
 */
const plannedTickets = (ctx: PoolContext, planDir: string): string[] => (existsSync(planDir)
  ? readdirSync(planDir, { withFileTypes: true }).filter((item) => item.isDirectory() && entryOf(ctx, item.name) !== undefined).map((item) => item.name) : []);

/**
 * Read a batch's order from its plan folder and record it in the tracker: each of `keys`, the tickets settled now, blocked by the tickets of the batch it waits on. The order
 * names every ticket the batch was planned with, so it is read against those folders as well as `keys`: a run answered by a person settles only the tickets still in
 * the batch, and the tickets planned before it are not given their relations again (A11-171). An order that fails its checks records nothing and is logged, and so is a
 * relation the tracker refuses: the plans stand without them. Returns the order, empty when there is none to use.
 * @param ctx the pool the run is on
 * @param planDir the batch's plan folder
 * @param keys the tickets settled now
 */
async function recordOrder(ctx: PoolContext, planDir: string, keys: readonly string[]): Promise<Order> {
  const path = join(planDir, ORDER_FILE);
  if (!existsSync(path) || !lstatSync(path).isFile()) return noOrderRecorded(keys);
  const read = parseOrder(readFileSync(path, "utf8"), [...new Set([...keys, ...plannedTickets(ctx, planDir)])]);
  if ("refusal" in read) return orderNotUsed(path, read.refusal);
  await recordOrderBlockers(ctx, keys, read.order);
  return read.order;
}

function noOrderRecorded(keys: readonly string[]): Order {
  log(`the planning run of ${keys.join(", ")} wrote no ${ORDER_FILE} as a plain file, so their order was not recorded`);
  return new Map();
}

function orderNotUsed(path: string, refusal: string): Order {
  log(`${path} was not used, so no order was recorded: ${refusal}`);
  return new Map();
}

async function recordOrderBlockers(ctx: PoolContext, keys: readonly string[], order: Order): Promise<void> {
  const add = ctx.source.addBlockers?.bind(ctx.source);
  for (const [key, { after }] of order) {
    if (add === undefined || after.length === 0 || !keys.includes(key)) continue;
    await recordBlocking(add, key, after);
  }
}


/** Record the tickets `after` as blocking `key` with `add`, the tracker's own call: a refusal is logged, and the plans stand without the relation. */
async function recordBlocking(add: (key: string, after: readonly string[]) => Promise<unknown>, key: string, after: readonly string[]): Promise<void> {
  const recorded = await attemptAsync(() => add(key, after));
  if (!recorded.ok) log(`${after.join(", ")} could not be recorded as blocking ${key}: ${messageOf(recorded.error)}`);
}
