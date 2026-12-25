// @ts-check

/** The attach of a batch's plans: each member's plan, its hand-back or fresh planner, and the order and placement of its tickets. */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { join } from "node:path";
import { forgetRun, log, messageOf, runMembers, runPlace, updateEach, isSameRun } from "../pool/pool-state.ts";
import { ORDER_FILE, PLAN_DIR, QUESTION_FILE } from "../worker-files/worker-files.ts";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { sendBack, toSendBack } from "../pool-ticket-text/pool-plan-send-back.ts";
import { batchPlanDone, finish, park } from "../queue/queue-transitions.ts";
import { QUESTION_CHARS } from "./pool-outcome.ts";
import { escalationItem, escalationReason, questionEscalation, questionText } from "../decisions/escalation.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { copyRefusedPlan, requeueFreshPlanner, isFreshPlannerLeft } from "./pool-replan-once.ts";
import { cloneRefusal, mergeWaits, parseOrder, unknownRepos } from "../plan-claims/batch-order.ts";
import { cloneOnDemand, organisationOf } from "../pool-prepare/pool-org-repos.ts";
import { namedIn } from "../worktree-ready/org-repos.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { sentBackRefusal, checksFor, planFiles } from "./plan-file-checks.ts";
import { roundEndsAt, recordedRound, reportedUnread, appendOutcomes } from "./round-records.ts";
import { end } from "./run-end.ts";
import { entryOf, attachFailed, replanThen, attachFiles, canSendBack, isWaitingToRetry, isEndingWhenUnsent } from "./plan-attach.ts";
import type { Order } from "../plan-claims/batch-order.types.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { FormatRefusal } from "../pool-ticket-text/pool-plan-send-back.types.ts";
import { ticketDir as ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { GivenUp, HandBack, HandedBackOutcome } from "./plan-attach.types.ts";
import type { Settling, BatchFailure, FreshChoice, MemberHandBack, BatchGivenUp, GivenUpSettling, GivenUpMember, Placing, AttachMembersRequest, MemberEndedRequest, SendBackIfAskedRequest, PlanOneRequest, PlaceNamedRequest, BlockingAdder } from "./batch-attach.types.ts";

/**
 * Attach each plan a batch's run left to its own ticket, and queue that ticket again to be worked. A ticket the run asked a question about is handed back to a person and parked (A11-171): the run keeps its workspace and
 * pane, which the person answers it in, and the tickets that were planned leave the batch. A ticket it wrote nothing for, or whose plan was refused, gets one fresh planning run of its own first (A11-492), and is handed back
 * only once its ticket has used that. The workspace is closed only when no ticket was handed back. The batch's order is recorded in the tracker first, so no ticket of the batch starts before its blockers are there to be
 * read. A person's answer settles the tickets still in the batch the same way, when the run writes `planned` again.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * A run that asked a person something stays open for the answer: its agent was told a person may answer it there. A ticket given a fresh planner asks nobody.
 * @param context the pool the run is on
 * @param entry the batch run
 */
export async function attachBatch(context: PoolContext, entry: Entry): Promise<void> {
  const { attaching } = context;
  const { name } = runPlace(context, entry);
  if (attaching.has(name) || isWaitingToRetry(context, name)) return;
  attaching.add(name);
  await attachHeld(context, entry, name);
}

async function attachHeld(context: PoolContext, entry: Entry, name: string): Promise<void> {
  const members = runMembers(context, entry);
  const handedBack = new Map<string, HandBack>();
  const attached = new Set<string>();
  try {
    await attachMembers(context, entry, { name, members, handedBack, attached });
  } catch (error) {
    batchAttachFailed(context, entry, { err: error, members, handedBack, attached });
  } finally {
    context.attaching.delete(name);
  }
}

async function attachMembers(context: PoolContext, entry: Entry, { name, members, handedBack, attached }: AttachMembersRequest): Promise<void> {
  const planDirectory = join(runPlace(context, entry).dir, PLAN_DIR);
  if (await didSendBackIfAsked({ ctx: context, entry, members, planDir: planDirectory })) return;
  for (const { ticket: { key } } of members) {
    await planOne({ ctx: context, key, planDir: planDirectory, attached, handedBack });
  }
  const order = await recordOrder(context, planDirectory, members.map(({ ticket }) => ticket.key));
  const { refused: misplaced, placed } = await placeUncloned(context, order);
  const still = members.filter((member) => isSameRun(context, member));
  if (still.length === 0) return;
  endMembers(context, entry, { name, members, still, planDir: planDirectory, handedBack, misplaced, placed, order });
}

function endMembers(context: PoolContext, entry: Entry, settling: Settling): void {
  const fresh = freshPlanners(context, { still: settling.still, planDir: settling.planDir, replans: (key) => settling.handedBack.get(key)?.replan === true });
  const parks = entry.workspace !== undefined && settling.still.some(({ ticket: { key } }) => settling.handedBack.has(key) && !fresh.has(key));
  if (!parks && entry.workspace) closeWorkspaceLater(context, entry.workspace);
  forgetRun(context, settling.name);
  const id = entry.workspace === undefined ? undefined : context.claudeSessions.get(entry.workspace);
  const ends = roundEndsAt(context, entry, { members: settling.members, outcomeOf: (key) => (fresh.has(key) ? "replaced" : settling.handedBack.get(key)?.outcome.kind ?? (settling.misplaced.has(key) ? "needs-human" : "planned")) });
  updateEach(context, settling.still, (queue, key) => batchMemberEnded(queue, key, { ctx: context, settling, fresh, parks, id, ends }));
  appendOutcomes(context, new Map([...ends].filter(([key]) => settling.still.some((member) => member.ticket.key === key))));
  if (settling.still.some(({ ticket: { key } }) => (!settling.handedBack.has(key) && !settling.misplaced.has(key)) || fresh.has(key))) context.wake.run();
}

function batchMemberEnded(queue: Queue, key: string, { ctx: context, settling, fresh, parks, id, ends }: MemberEndedRequest): Queue {
  const { now } = context;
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
async function didSendBackIfAsked({ ctx: context, entry, members, planDir: planDirectory }: SendBackIfAskedRequest): Promise<boolean> {
  const back = canSendBack(entry) ? toSendBack(context, entry, members.flatMap((member) => formatRefusalIn(context, member, join(planDirectory, member.ticket.key)) ?? [])) : [];
  return back.length > 0 && ((await sendBack(context, entry, back)) === null || !isEndingWhenUnsent(back));
}

async function planOne({ ctx: context, key, planDir: planDirectory, attached, handedBack }: PlanOneRequest): Promise<void> {
  const handBack = await planOneOfBatch(context, key, join(planDirectory, key));
  if (handBack === null) attached.add(key);
  else handedBack.set(key, handBack);
}

/**
 * The attach of the batch run `entry` of the pool `context` threw as `failure` says: tried again later, as {@link attachFailed} decides, or given up ({@link giveUpBatch}). A member that is a person's gets no fresh planner: one
 * handed back for a person's reason in the pass that threw, such as its question, and one the pass never reached whose folder holds a question or a plan that states a conflict with a person's decision. A run stopped
 * meanwhile is left as it is.
 */
function batchAttachFailed(context: PoolContext, entry: Entry, failure: BatchFailure): void {
  const still = failure.members.filter((member) => isSameRun(context, member));
  if (still.length === 0) return;
  const planDirectory = join(runPlace(context, entry).dir, PLAN_DIR);
  const isUnread = (member: Entry): boolean => !failure.handedBack.has(member.ticket.key) && !failure.attached.has(member.ticket.key);
  const people = new Set(still.filter((member) => isUnread(member) && isAskingPerson(context, member, join(planDirectory, member.ticket.key))).map(({ ticket }) => ticket.key));
  const isOfPerson = (key: string): boolean => people.has(key) || (failure.handedBack.has(key) && failure.handedBack.get(key)?.replan !== true);
  const giveUp = (given: GivenUp): void => giveUpBatch(context, entry, { still, attached: failure.attached, ofPerson: isOfPerson, given });
  attachFailed(context, still[0], { err: failure.err, failed: "the plans could not be attached", files: `their files are in ${join(runPlace(context, entry).dir, PLAN_DIR)}`, giveUp });
}

/**
 * Whether batch member `member`'s folder `directory`, read by the pool `context`, is a person's: it holds a question, or a plan that states a conflict with a person's decision (A11-492). A folder the board cannot read says
 * neither: its member gets a fresh planner, whose brief names the failure.
 */
function isAskingPerson(context: PoolContext, member: Entry, directory: string): boolean {
  try {
    return hasPersonsWord(context, member, directory);
  } catch {
    return false;
  }
}

/** {@link asksPerson}, throwing what reading the folder `directory` of `member` throws in the pool `context`. */
function hasPersonsWord(context: PoolContext, member: Entry, directory: string): boolean {
  if (existsSync(join(directory, QUESTION_FILE))) return true;
  if (!hasPlanFiles(directory)) return false;
  const { key } = member.ticket;
  const closed = closedWorkOf(ticketDirectory(context.settings, key));
  const found = planFiles(directory, checksFor(runPlace(context, member).dir, key, { given: member.findingsGiven, read: member.briefedAgainst, ticket: member.ticket, closed }));
  return "refusal" in found && found.contradicts === true;
}

/** The fresh planning runs the pool `context` gives the members `choice` names (A11-492), each that has its fresh planner left: the copies of its plan, from its own folder, by its ticket's key. */
function freshPlanners(context: PoolContext, choice: FreshChoice): Map<string, string[]> {
  const fresh = new Map<string, string[]>();
  const isChosen = (member: Entry): boolean => choice.replans(member.ticket.key) && isFreshPlannerLeft(entryOf(context, member.ticket.key) ?? member);
  const chosenMembers = choice.still.filter(isChosen);
  for (const member of chosenMembers) {
    fresh.set(member.ticket.key, copyRefusedPlan(context, member.ticket.key, join(choice.planDir, member.ticket.key)));
    log(`${member.ticket.key}: its batch's planning run left no plan the board could attach, so a fresh planning run of its own is queued, once, instead of parking it for a person`);
  }
  return fresh;
}

/** What a batch member handed back records of the run's round: the run's Claude session `id`, when herdr reported one, and its share of the round's `ends` for ticket `key`. PURE. */
const memberRecord = (id: string | undefined, ends: ReadonlyMap<string, RoundEnd>, key: string): MemberHandBack["record"] => ({ ...(id === undefined ? {} : { session: id }), ...recordedRound(ends, key) });

/** `queue` with batch member `key` handed back as `handBack` says. PURE. */
function handBackMember(queue: Queue, key: string, handBack: MemberHandBack): Queue {
  const { outcome, fresh, parks, at, record } = handBack;
  if (fresh === undefined) return (parks ? park : finish)(queue, key, { outcome, now: at, record });
  return requeueFreshPlanner(replace(queue, key, (each) => (record?.outcomeRun === undefined ? each : { ...each, outcomeRun: record.outcomeRun })), key, { copies: fresh, refusal: outcome.reason, at });
}

/**
 * The attach of the batch run `entry` of the pool `context` was given up as `givenUp` says (A11-492): each member not attached in the pass that failed gets one fresh planning run of its own, briefed with why, unless its ticket
 * has used that or it is a person's; the rest are handed to a person, as the whole batch was before. A member attached in that pass is handed back too: the batch's order was never recorded, so it may not start.
 */
function giveUpBatch(context: PoolContext, entry: Entry, givenUp: BatchGivenUp): void {
  const { still, attached, ofPerson: isOfPerson, given } = givenUp;
  const fresh = freshPlanners(context, { still, planDir: join(runPlace(context, entry).dir, PLAN_DIR), replans: (key) => !attached.has(key) && !isOfPerson(key) });
  if (fresh.size === 0) return end(context, entry, { kind: "needs-human", reason: given.reason });
  const parks = entry.workspace !== undefined && still.some(({ ticket: { key } }) => !fresh.has(key));
  if (!parks && entry.workspace) closeWorkspaceLater(context, entry.workspace);
  settleGivenUp(context, entry, { ...givenUp, fresh, parks });
}

/** Record in the pool `context` how each member of the batch run `entry` ends, as `settling` says, with the round each ends, and ask for a pass: a member given a fresh planner is a start to decide. */
function settleGivenUp(context: PoolContext, entry: Entry, settling: GivenUpSettling): void {
  const id = entry.workspace === undefined ? undefined : context.claudeSessions.get(entry.workspace);
  const ends = roundEndsAt(context, entry, { members: settling.still, outcomeOf: (key) => (settling.fresh.has(key) ? "replaced" : "needs-human") });
  forgetRun(context, runPlace(context, entry).name);
  const at = context.now();
  updateEach(context, settling.still, (queue, key) => givenUpMember(reportedUnread(queue, { ends, key, at }), key, { ...settling, at, record: memberRecord(id, ends, key) }));
  appendOutcomes(context, ends);
  context.wake.run();
}

/** `queue` with batch member `key` settled as `member` says: handed back, with a fresh planner when it has one ({@link giveUpBatch}). PURE. */
function givenUpMember(queue: Queue, key: string, member: GivenUpMember): Queue {
  const { given, fresh, parks, at, record } = member;
  const outcome: HandedBackOutcome = { kind: "needs-human", reason: fresh.has(key) ? given.why : given.reason };
  return handBackMember(queue, key, { outcome, fresh: fresh.get(key), parks, at, record });
}

/**
 * The repositories of `order` that are no clone of this machine, cloned when they are the organisation's (`cloneOnDemand`) and so no longer unknown: the plan keeps the repository, under the key the host file holds the clone by (a repository
 * the host holds under another name, such as `main-app` for `web`, is stored under that). A repository that is not the organisation's, or that could not be cloned, is refused by `unknownRepos` and `cloneRefusal`.
 * @param context the pool the run is on
 * @param order the batch's order: each ticket with the repository its planner named
 */
async function placeUncloned(context: PoolContext, order: Order): Promise<Placing> {
  const unknown = unknownRepos(order, Object.keys(context.settings.clones));
  const organisation = unknown.size === 0 ? null : await organisationOf(context);
  if (organisation === null || "unreadable" in organisation) return { refused: unknown, placed: new Map() };
  const refused = new Map(unknown);
  const placed = new Map<string, string>();
  for (const key of unknown.keys()) {
    const named = namedIn(order.get(key)?.repo ?? "", { live: organisation.repositories, clones: context.settings.clones, codeHost: context.codeHost });
    if (named !== null) await placeNamed(context, { key, named, refused, placed });
  }
  return { refused, placed };
}

/** Whether a batch member's folder `directory` holds plan files and no question: what {@link planOneOfBatch} hands to {@link attachFiles}. */
const hasPlanFiles = (directory: string): boolean => existsSync(directory) && lstatSync(directory).isDirectory() && !existsSync(join(directory, QUESTION_FILE)) && readdirSync(directory).length > 0;

async function placeNamed(context: PoolContext, { key, named, refused, placed }: PlaceNamedRequest): Promise<void> {
  try {
    refused.delete(key);
    placed.set(key, await cloneOnDemand(context, named));
  } catch (error) {
    refused.set(key, cloneRefusal(key, named.fullName, messageOf(error).split("\n", 1)[0]));
  }
}

/**
 * The refusal of batch member `member`'s plan in its plan folder `directory` that its planner can fix (A11-288, A11-484), or null when the folder holds a question, nothing, a plan the board takes, or one refused for a
 * reason that is not the planner's. Only a folder {@link planOneOfBatch} would hand to {@link attachFiles} is read.
 * @param context the pool the run is on
 * @param member the batch member whose plan is read
 * @param directory the member's plan folder
 */
function formatRefusalIn(context: PoolContext, member: Entry, directory: string): FormatRefusal | null {
  if (!hasPlanFiles(directory)) return null;
  const { key } = member.ticket;
  const closed = closedWorkOf(ticketDirectory(context.settings, key));
  const found = planFiles(directory, checksFor(runPlace(context, member).dir, key, { given: member.findingsGiven, read: member.briefedAgainst, ticket: member.ticket, closed }));
  return "refusal" in found ? sentBackRefusal(member, found) : null;
}

/**
 * Attach one batch ticket's plan from its folder, `directory`. Null once it is attached, or else how the ticket is handed back. The
 * unattended run made the folder and everything in it, so a link is never followed: it could point the board at a secret, which the board
 * would then upload or show.
 * A question names the item of the escalation list it is for, and one that names none got past the stop hook's bound and is marked, so it is seen and counted.
 * @param context the pool the run is on
 * @param key the batch member's ticket key
 * @param directory the member's folder under the plan folder
 */
async function planOneOfBatch(context: PoolContext, key: string, directory: string): Promise<HandBack | null> {
  const nothing = replanThen(`the planning run wrote nothing for ${key}: no plan and no ${QUESTION_FILE} in ${directory}`);
  if (!existsSync(directory)) return nothing;
  if (!lstatSync(directory).isDirectory()) return replanThen(`the planner left ${directory}, which is not a plain folder`);
  const question = join(directory, QUESTION_FILE);
  if (existsSync(question)) return questionHandBack(question);
  return readdirSync(directory).length === 0 ? nothing : attachFiles(context, key, directory);
}

function questionHandBack(question: string): HandBack {
  if (!lstatSync(question).isFile()) return replanThen(`the planner left ${question}, which is not a plain file`);
  const asked = readFileSync(question, "utf8");
  const item = escalationItem(questionEscalation(asked));
  return { outcome: { kind: "needs-human", reason: escalationReason(item?.id, `the planner needs a person: ${questionText(asked).slice(0, QUESTION_CHARS)}`), ...(item === undefined ? {} : { escalation: item.id }) } };
}

/**
 * The tickets the batch's run has a folder for under `planDirectory` that are on the board: those it was planned with, including the ones planned and gone from the batch since.
 * A folder that is no ticket of the board's is nothing the order may name.
 * @param context the pool the run is on
 * @param planDirectory the batch's plan folder
 */
const plannedTickets = (context: PoolContext, planDirectory: string): string[] => (existsSync(planDirectory)
  ? readdirSync(planDirectory, { withFileTypes: true }).filter((item) => item.isDirectory() && entryOf(context, item.name) !== undefined).map((item) => item.name) : []);

/**
 * Read a batch's order from its plan folder and record it in the tracker: each of `keys`, the tickets settled now, blocked by the tickets of the batch it waits on. The order
 * names every ticket the batch was planned with, so it is read against those folders as well as `keys`: a run answered by a person settles only the tickets still in
 * the batch, and the tickets planned before it are not given their relations again (A11-171). An order that fails its checks records nothing and is logged, and so is a
 * relation the tracker refuses: the plans stand without them. Returns the order, empty when there is none to use.
 * @param context the pool the run is on
 * @param planDirectory the batch's plan folder
 * @param keys the tickets settled now
 */
async function recordOrder(context: PoolContext, planDirectory: string, keys: readonly string[]): Promise<Order> {
  const path = join(planDirectory, ORDER_FILE);
  if (!existsSync(path) || !lstatSync(path).isFile()) return noOrderRecorded(keys);
  const read = parseOrder(readFileSync(path, "utf8"), [...new Set([...keys, ...plannedTickets(context, planDirectory)])]);
  if ("refusal" in read) return orderNotUsed(path, read.refusal);
  await recordOrderBlockers(context, keys, read.order);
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

async function recordOrderBlockers(context: PoolContext, keys: readonly string[], order: Order): Promise<void> {
  const add = context.source.addBlockers?.bind(context.source);
  for (const [key, { after }] of order) {
    if (add === undefined || after.length === 0 || !keys.includes(key)) continue;
    await recordBlocking(add, key, after);
  }
}


/** Record the tickets `after` as blocking `key` with `add`, the tracker's own call: a refusal is logged, and the plans stand without the relation. */
async function recordBlocking(add: BlockingAdder, key: string, after: readonly string[]): Promise<void> {

  const recorded = await attemptAsync(() => add(key, after));
  if (!recorded.ok) log(`${after.join(", ")} could not be recorded as blocking ${key}: ${messageOf(recorded.error)}`);
}
