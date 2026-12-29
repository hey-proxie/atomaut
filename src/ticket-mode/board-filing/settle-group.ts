// @ts-check
/**
 * What a filing pass does with each group it has gathered (HEY-265): hold it when a guard rail does, else merge it into the ticket that already says it, else file it as one ticket. A group that stays held is compared with the tracker too,
 * when it is first held and then once a day, so a duplicate leaves the list without waiting for the cap. Just before a finding is searched for, its finder's Decisions and its line of descent are read (HEY-324, `descent/`).
 *
 * NOTHING IS LOST TO A FAILURE. A search, a relation, a comment or a filing the tracker does not take leaves the finding held, and it is tried again.
 */
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import type { TicketArchived } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { fileWith, LIMIT_REFUSAL } from "../board-routes/tracker-write-route.ts";
import type { TrackerWriteDependencies } from "../board-routes/tracker-write-route.types.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { messageOf } from "../pool/pool-state.ts";
import { readChoice } from "../read-routes.ts";
import { recentlyArchivedIn } from "../tracker-upkeep/state.ts";
import { noteFiled, noteQueued, noteRefused } from "../tracker-upkeep/sweep.ts";
import type { HoldReason } from "./agent-hold.types.ts";
import { coveredBy } from "./covering.ts";
import type { Covering } from "./covering.types.ts";
import { declinedReason } from "./descent/declined.ts";
import { withLine } from "./descent/line.ts";
import { declineOf, placementOf } from "./descent/placement.ts";
import type { Placed, Placement, PlacementReads } from "./descent/placement.types.ts";
import { alsoFoundLine, alsoFoundLines } from "./held-pass.ts";
import { withDescent, withDropped, withFiled } from "./ledger.ts";
import type { FilingLedger } from "./ledger.types.ts";
import type { PassState } from "./pass-state.ts";
import type { Holding } from "./pass-state.types.ts";
import { membersOf, severityField } from "./pending.ts";
import type { Filing, HeldPending, Pending, PendingFinding, PendingGroup, PendingRequest } from "./pending.types.ts";
import type { ErrorBody } from "./route.types.ts";
import { commentFoundOnce, coveringOf } from "./same-defect.ts";
import type { Covered, FiledRecord, FiledTicket, Linking, PlacedGroup, Refusal, RelatedFinding, TicketArchivedFlag, TicketGroup, TicketPair } from "./settle-group.types.ts";
import { queueAsked } from "./writer-requests.ts";
import type { AgentQueue } from "./writer-requests.types.ts";

/** How long a held group is left before it is compared with the tracker again, and the most held groups one pass compares. */
const COMPARE_EVERY_MS = 24 * 60 * 60 * 1000;
const COMPARED_PER_PASS = 10;

/**
 * Whether `group` is filed as a ticket. PURE.
 * @param group filings of one defect, the one that stands for them first
 */
const isTicketGroup = (group: PendingGroup): group is TicketGroup => group.first.kind !== "request";

/**
 * File or merge each of `groups` in turn while the guard rails let it, and answer the ones they hold, in order.
 * @param state the pass
 * @param groups the groups, the most urgent first
 */
export async function fileInOrder(state: PassState, groups: readonly PendingGroup[]): Promise<HeldPending[]> {
  const held: HeldPending[] = [];
  for (const group of groups) {
    const why = state.holdReason(group.first.id);
    if (why === null) await settle(state, group);
    else held.push({ group, why });
  }
  return held;
}

/**
 * Compare the groups of `held` that are due for it with the tracker, merge the ones a ticket covers, and answer the rest, in order.
 * @param state the pass
 * @param held the groups the guard rails hold
 */
export async function compareHeld(state: PassState, held: readonly HeldPending[]): Promise<HeldPending[]> {
  const comparedOf = ({ group }: HeldPending): number => state.ledger.compared?.[group.first.id] ?? 0;
  const due = held.filter((each) => isTicketGroup(each.group) && state.at - comparedOf(each) >= COMPARE_EVERY_MS).toSorted((a, b) => comparedOf(a) - comparedOf(b)).slice(0, COMPARED_PER_PASS);
  const merged = new Set<HeldPending>();
  for (const each of due) if (await isMergedWhileHeld(state, each.group as TicketGroup)) merged.add(each);
  return held.filter((each) => !merged.has(each));
}

/**
 * Compare the held `group` with the tracker, and merge it into the ticket that covers it, answering whether there was one. A search that failed is asked again at the next pass.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
async function isMergedWhileHeld(state: PassState, group: TicketGroup): Promise<boolean> {
  const covering = await compared(state, group);
  if (covering.state === "covered") await merge(state, group, covering);
  else if (covering.state === "clear") state.noteCompared(group.first.id);
  return covering.state === "covered";
}

/**
 * Settle `group`, which no guard rail holds: queued when it is a request, merged into the ticket that covers it, or filed.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
async function settle(state: PassState, group: PendingGroup): Promise<void> {
  if (!isTicketGroup(group)) return queueRequest(state, group.first as PendingRequest);
  if (group.first.kind === "detector") return searchAndFile(state, group, null);
  const read = await attemptAsync(() => placed(state, group));
  if (!read.ok) return holdUnplaced(state, group, read.error);
  if (read.value !== null) await searchAndFile(state, read.value.group, read.value.placement);
}

/**
 * The findings of `group` still wanted and where their ticket stands, or null when all were declined. THROWS when the tracker cannot be asked.
 * @param state the pass
 * @param group findings of one defect, the one that stands for them first
 */
async function placed(state: PassState, group: TicketGroup): Promise<PlacedGroup | null> {
  const wanted = await withoutDeclined(state, group);
  return wanted === null ? null : { group: wanted, placement: await placementOf(readsOf(state), findingsOf(wanted).map(placedOf)) };
}

/**
 * Hold `group`, whose line of descent could not be read, to be tried again.
 * @param state the pass
 * @param group findings of one defect
 * @param error why the read failed
 */
function holdUnplaced(state: PassState, group: TicketGroup, error: unknown): void {
  state.say(`board filing: ${group.first.id} waits: its line of descent could not be read: ${messageOf(error)}`);
  holdToRetry(state, membersOf(group), "the tracker could not be read");
}

/**
 * Merge `group` into the ticket that covers it, or file it.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param placement where the ticket filed for it stands, null for a detector's item
 */
async function searchAndFile(state: PassState, group: TicketGroup, placement: Placement | null): Promise<void> {
  const covering = await compared(state, group);
  if (covering.state === "unknown") return holdToRetry(state, membersOf(group), "the tracker could not be searched");
  await (covering.state === "covered" ? merge(state, group, covering) : fileGroup(state, group, placement));
}

/** The members of a `group` of findings. */
const findingsOf = (group: PendingGroup): PendingFinding[] => membersOf(group) as PendingFinding[];

/** The finding's `title`, `filing`, `runKey`, `exempt` and `released`, as placing reads them. PURE. */
const placedOf = ({ title, filing, runKey, exempt, released }: PendingFinding): Placed => ({ title, description: filing.description, runKey, exempt, released: released === true });

/** What placing reads of the pass's `state`. */
const readsOf = (state: PassState): PlacementReads => ({ descent: state.ledger.descent ?? {}, read: (key) => state.readTicket(key) });

/**
 * `group` without the findings its finder's Decisions decline, each of which is recorded as dropped with the sentence; null when none is left. THROWS when the tracker cannot be asked.
 * @param state the pass
 * @param group what is to be filed, the finding that stands for it first
 */
async function withoutDeclined(state: PassState, group: TicketGroup): Promise<TicketGroup | null> {
  const wanted: PendingFinding[] = [];
  for (const finding of findingsOf(group)) {
    const sentence = await declineOf(readsOf(state), placedOf(finding));
    if (sentence === null) wanted.push(finding);
    else drop(state, finding, declinedReason(finding.runKey, sentence));
  }
  const [first, ...others] = wanted;
  return first === undefined ? null : { ...group, first, others, released: first.released };
}

/**
 * Record `finding` as dropped, for `reason`.
 * @param state the pass
 * @param finding what a run found
 * @param reason why
 */
function drop(state: PassState, finding: PendingFinding, reason: string): void {
  const { id, title, runKey } = finding;
  state.record((ledger) => withDropped(ledger, id, { at: state.at, reason, title, runKey }));
  state.say(`board filing: dropped ${id}: ${reason}`);
}

/**
 * Hold `members` until a later pass, for `why`. A detector's item is not: its detector names it again.
 * @param state the pass
 * @param members the filings
 * @param why what failed
 */
function holdToRetry(state: PassState, members: readonly Pending[], why: string): void {
  for (const member of members) if (member.kind !== "detector") state.holdForRetry({ ...holdingOf(member), reason: `${why}: ${wouldWords(member)}` });
}

/**
 * What the tracker says of `group`. A ticket covers a detector's item by naming its target, and a finding by naming its title or by a title like it; the last needs a tracker that takes comments, and never overrules a person's release.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
function compared(state: PassState, group: TicketGroup): Promise<Covering> {
  const { source } = state.ctx;
  const tracker = { source, at: state.at, recentlyArchived: () => recentlyArchivedIn(state.ctx.settings.stateDir) };
  const { first } = group;
  if (first.kind === "detector") return coveredBy(tracker, state.say, first.target);
  if (group.released || source.comment === undefined) return coveredBy(tracker, state.say, first.title);
  return coveringOf(tracker, state.say, { title: first.title, runKeys: runKeysOf(group), heldTitles: state.marked.lastHeld.map(({ title }) => title) });
}

/**
 * The runs that found `group`, each once. PURE.
 * @param group filings of one defect, the one that stands for them first
 */
export const runKeysOf = (group: PendingGroup): string[] => [...new Set(membersOf(group).flatMap(({ runKey }) => (runKey === null ? [] : [runKey])))];

/**
 * Join `group` to the ticket that covers it: a detector's item is left alone for a while, and each finding is related to the ticket and recorded under it, its text kept as a comment when only the titles are alike.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param covering the ticket
 */
async function merge(state: PassState, group: TicketGroup, covering: Covered): Promise<void> {
  if (group.first.kind === "detector") return state.hush(group.first.id);
  if (covering.alike === true) return mergeAlike(state, group, covering.key);
  for (const member of [group.first, ...group.others]) await relateOrRetry(state, member, covering.key);
}

/**
 * Join `group` to the open ticket `key`, whose title is like its own: each run is related, then the finding is written as one comment, and only then is it recorded. A failure of either leaves the group held; relating again is harmless.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param key the ticket
 */
async function mergeAlike(state: PassState, group: TicketGroup, key: string): Promise<void> {
  const members = membersOf(group);
  if (!(await isRelatedAndSaid(state, group, key))) {
    for (const { id } of members) state.hush(id);
    return holdToRetry(state, members, `it could not be joined to ${key}`);
  }
  for (const { id } of members) state.record((ledger) => withFiled(ledger, id, { key, now: state.at, counted: false }));
  state.say(`board filing: ${group.first.id} is joined to ${key}, whose title is like it, so nothing was filed`);
}

/**
 * Relate each run of `group` to the ticket `key` and comment the finding on it, answering whether both were done.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param key the ticket
 */
async function isRelatedAndSaid(state: PassState, group: TicketGroup, key: string): Promise<boolean> {
  for (const runKey of runKeysOf(group)) if (!(await isLinkedTo(state, runKey, key))) return false;
  return isCommentedOnce(state, group, key);
}

/**
 * Comment the finding of `group` on the ticket `key`, unless it is there already, answering whether it is there now. A failure is said.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param key the ticket
 */
async function isCommentedOnce(state: PassState, group: TicketGroup, key: string): Promise<boolean> {
  try {
    await commentFoundOnce(state.ctx.source, key, withAlso(state, group));
    return true;
  } catch (error) {
    state.say(errorLine(`board filing: ${group.first.id} could not be commented on ${key}: ${messageOf(error)}`, { code: "tracker-comment-failed", ticket: key }));
    return false;
  }
}

/**
 * File `group` as one ticket, relate its finder's ticket, and record the others under it.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param placement where the ticket stands, null for a detector's item
 */
async function fileGroup(state: PassState, group: TicketGroup, placement: Placement | null): Promise<void> {
  const key = await fileFor(state, group, placement);
  if (key === null) return holdToRetry(state, membersOf(group), "the tracker did not file it at the last try");
  if (group.first.runKey !== null) await isLinkedTo(state, key, group.first.runKey);
  for (const other of group.others) await relateOrRetry(state, other, key);
}

/**
 * What `group` is filed with: its first member's filing, with a line for each other member and for each filing a person merged into one of them.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 */
export function withAlso(state: PassState, group: TicketGroup): Filing {
  const { filing } = group.first;
  const lines = [...group.others.map(alsoFoundLine), ...membersOf(group).flatMap(({ id }) => alsoFoundLines(state.marked, id))];
  return lines.length === 0 ? filing : { ...filing, description: `${filing.description.trimEnd()}\n\n${lines.join("\n")}\n` };
}

/**
 * File `group` through the write `file_ticket` makes: the key filed, recorded at once, or null when the tracker refused.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param placement where the ticket stands, null for a detector's item
 */
async function fileFor(state: PassState, group: TicketGroup, placement: Placement | null): Promise<string | null> {
  const { id } = group.first;
  const filing = withAlso(state, group);
  const description = placement === null ? filing.description : withLine(filing.description, placement.line);
  const [status, answer] = await fileWith(writeDependenciesOf(state), { ...filing, description, priority: "none", parent: null });
  if (status !== 200) return refused(state, group, (answer as ErrorBody).error);
  const { key } = answer as FiledTicket;
  state.record((ledger) => recorded(withFiled(ledger, id, { key, now: state.at, counted: true }), { key, title: group.first.title, placement, at: state.at }));
  state.say(`board filing: filed ${key} for ${id}${placement?.parked === true ? ", left in the backlog" : ""}`);
  return key;
}

/**
 * `ledger` with the line of the filed finding `key`; unchanged for a detector's item. PURE.
 * @param ledger the ledger with the filing
 * @param filed the ticket, its title, where it stands and when it was filed
 */
function recorded(ledger: FilingLedger, filed: FiledRecord): FilingLedger {
  const { key, title, placement, at } = filed;
  if (placement === null) return ledger;
  const { line, parked, exempt } = placement;
  return withDescent(ledger, key, { line, title, at, parked, ...(exempt && { exempt: true as const }) });
}

/**
 * The write's seams: the tracker, the clock and the tracker-full report, as the write route has them.
 * @param state the pass
 */
function writeDependenciesOf(state: PassState): TrackerWriteDependencies {
  const { source, now, settings: { stateDir } } = state.ctx;
  return { source, now, noteRefused: (message) => noteRefused(stateDir, message, now()), noteFiled: () => noteFiled(stateDir) };
}

/**
 * Say that the tracker refused to file `group` with `error`, and leave it alone for a while. A refusal for the plan's limit holds the rest of the pass.
 * @param state the pass
 * @param group filings of one defect, the one that stands for them first
 * @param error the tracker's words
 */
function refused(state: PassState, group: TicketGroup, error: string): null {
  if (LIMIT_REFUSAL.test(error)) state.noteFull();
  state.notFiled(group.first.id, error);
  for (const { id } of group.others) state.hush(id);
  return null;
}

/**
 * Hand the run's request `pending` to the ticket writer, or hold it to wait its turn when the writer has no room (it is tried at every pass until it is queued), and record it as filed under the writer run, not counted: the day's cap counts it through the log of agent requests.
 * @param state the pass
 * @param pending the request
 */
function queueRequest(state: PassState, pending: PendingRequest): void {
  const answer = queueAsked({ queue: agentQueueOf(state), ledger: state.ledger, trackerFull: state.full, released: pending.released }, pending.asked);
  if ("held" in answer) return holdRequest(state, pending, answer.held);
  if ("failed" in answer) {
    state.say(`board filing: ${pending.runKey}'s request to the ticket writer was not queued: ${answer.failed}`);
    return state.holdForRetry({ ...holdingOf(pending), reason: `waiting for the ticket writer (${answer.failed}): ${wouldWords(pending)}` }, "writer");
  }
  const unrecorded = noteQueued(state.ctx.settings.stateDir);
  if (unrecorded !== null) state.say(`board filing: ${unrecorded}`);
  state.record((ledger) => withFiled(ledger, pending.id, { key: answer.id, now: state.at, counted: false }));
  state.say(`board filing: queued ticket-writer request ${answer.id} for ${pending.runKey}'s run`);
}

/**
 * Hold the request `pending`, which queueing it found held.
 * @param state the pass
 * @param pending the request
 * @param why the hold
 */
const holdRequest = (state: PassState, pending: PendingRequest, why: HoldReason): void => holdGroup(state, { group: { ...pending, first: pending, others: [] }, why });

/**
 * Hold every member of the group that a guard rail stops.
 * @param state the pass
 * @param held the group, and why it is held
 */
export function holdGroup(state: PassState, held: HeldPending): void {
  const { group, why } = held;
  for (const member of membersOf(group)) state.holdInOrder({ ...holdingOf(member), reason: `${why.text}: ${wouldWords(member)}` }, why.why);
}

/**
 * What a held filing is, beyond why it is held. PURE.
 * @param member the filing
 */
function holdingOf(member: Pending): Omit<Holding, "reason"> {
  const { id, title, runKey, since, severity } = member;
  return { id, title, runKey, since, ...severityField(severity) };
}

/**
 * What the board would do with `member`, in words. PURE.
 * @param member the filing
 */
function wouldWords(member: Pending): string {
  if (member.kind === "detector") return `would file ${member.title}`;
  return member.kind === "finding" ? `would file ${member.title} (found by ${member.runKey}'s worker)` : `would queue the ticket-writer request "${member.title}" (asked by ${member.runKey}'s run)`;
}

/**
 * What queueing an agent's request needs of the board.
 * @param state the pass
 */
function agentQueueOf(state: PassState): AgentQueue {
  const { settings, store, wake } = state.ctx;
  return { settings, store, choice: () => readChoice(join(settings.stateDir, "tickets", "choice.json")), now: () => state.at, wake: () => wake.run() };
}

/**
 * Relate the run of `finding` to the ticket `to` and record the finding under it, or hold it to be tried again when the tracker refuses.
 * @param state the pass
 * @param finding what a run found and an existing ticket says
 * @param to the ticket that covers it
 */
export async function relateOrRetry(state: PassState, finding: PendingFinding, to: string): Promise<void> {
  if (!(await isRelated(state, finding, to))) holdToRetry(state, [finding], `it could not be related to ${to}`);
}

/**
 * Relate the run's ticket of `finding` to `to`, and record `to` as the finding's ticket, so nothing is filed for it. A relation the tracker refuses is said and tried again later, but one for an archived ticket is taken as made (HEY-465): answers whether there is nothing left to try.
 * @param state the pass
 * @param finding the finding's id, and its run's ticket key
 * @param to the ticket that covers the finding
 */
export async function isRelated(state: PassState, finding: RelatedFinding, to: string): Promise<boolean> {
  const related = await isLinkedTo(state, finding.runKey, to);
  if (related) state.record((ledger) => withFiled(ledger, finding.id, { key: to, now: state.at, counted: false }));
  else state.hush(finding.id);
  return related;
}

/**
 * Whether `from` is now related to `to`. A tracker that cannot relate tickets is said, and counts as related, so a finding is not looked at again for it.
 * @param state the pass
 * @param from the ticket the relation is made on
 * @param to the other ticket
 */
async function isLinkedTo(state: PassState, from: string, to: string): Promise<boolean> {
  const { source } = state.ctx;
  if (hasFeatures(source, "link")) return isLinkedOrSaid(state, source, { from, to });
  state.say(`board filing: this tracker cannot relate tickets, so ${from} is not related to ${to}`);
  return true;
}

/**
 * Relate the two tickets of `pair` on a tracker that can, answering whether it was done. A refusal is said. One for an archived ticket counts as done (HEY-465): no later try can make the link, so it is said once, as info.
 * @param state the pass
 * @param source the pass's tracker, which can relate tickets
 * @param pair the tickets
 * @param pair.from the ticket the relation is made on
 * @param pair.to the other ticket
 */
async function isLinkedOrSaid(state: PassState, source: Linking, { from, to }: TicketPair): Promise<boolean> {
  try {
    await source.link(from, to, "related");
    return true;
  } catch (error) {
    return isRefusalOfNoUse(state, { from, to, error });
  }
}

/**
 * Say why the tracker refused to relate the two tickets of `refusal`, and answer whether trying again is of no use.
 * @param state the pass
 * @param refusal the tickets, and what the tracker threw
 * @param refusal.from the ticket the relation is made on
 * @param refusal.to the other ticket
 * @param refusal.error what the tracker threw
 */
function isRefusalOfNoUse(state: PassState, { from, to, error }: Refusal): boolean {
  const isArchived = isTicketArchived(error);
  state.say(isArchived
    ? levelLine(`board filing: ${from} is not related to ${to}: one of them is archived, so the tracker takes no link`, "info")
    : levelLine(`board filing: ${from} could not be related to ${to}: ${messageOf(error)}`, "error"));
  return isArchived;
}

/** Whether `error` carries the tracker's marker of an archived ticket (tracker contract, `TicketArchived`). PURE. */
const isTicketArchived = (error: unknown): error is TicketArchived => Error.isError(error) && (error as TicketArchivedFlag).ticketArchived === true;
