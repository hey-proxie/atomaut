// @ts-check
/**
 * What a filing pass finds unsettled (HEY-265): the detector items that are due, the findings and writer requests of the runs on the queue, and those of runs that left it, as long as the last pass held them. What the daily cap does not
 * govern is settled here and not answered: a finding in an escalation item's area is held for a person before any other rule, then one that a rule of `tickets.filing.gather` matches is held as gathered (HEY-609), then one that names no rule and was seen on one page or in one reading only (HEY-523), one about another board's repository goes to that board once every run is read (`elsewhere.ts`) or is held, one that names a ticket is related to that ticket, and one
 * whose step has happened is dropped. A run that left the queue is also read when a person released a finding of it that a decision dropped (HEY-324).
 */
import { join } from "node:path";

import { repositorySlugOf } from "../board-view/pull-url.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { reposOfEntry } from "../repo-holds/holds.ts";
import { movedRepositoryOf, ownerWanted } from "../repo-holds/owning-board.ts";
import { currentRepositoryOf, namedRepositories, repositoryOwner } from "../repo-holds/repository-owner.ts";
import { warmOrigins } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { declinedIn } from "./descent/declined.ts";
import { isExempt } from "./descent/exempt.ts";
import { foundByLine } from "./descent/line.ts";
import { decisionOf, descriptionOf, titleOf } from "./detectors.ts";
import type { Candidate } from "./detectors.types.ts";
import { sendElsewhere } from "./elsewhere.ts";
import { findingHash, FOUND_FILE, readFindings, writtenAt } from "./found.ts";
import type { Finding, Single } from "./found.types.ts";
import type { Match, Named, NameOf, Read, ReleasedDrop, Run, RunFiles, Settle } from "./gather.types.ts";
import { ruleFor } from "./gathered.ts";
import { happenedWords } from "./happened-step.ts";
import type { HeldEntry, HeldMeta } from "./held.types.ts";
import { whyWords } from "./held-words.ts";
import { firstSeen, FOUND_PREFIX, withDropped, WRITER_REQUEST_PREFIX } from "./ledger.ts";
import { didFileMovedItem, holdUnconfirmed, movedMeta } from "./moved.ts";
import type { Bound } from "./moved.types.ts";
import type { PassState } from "./pass-state.ts";
import { severityField } from "./pending.ts";
import type { Filing, Pending, PendingDetector, PendingFinding, PendingRequest } from "./pending.types.ts";
import { relateOrRetry } from "./settle-group.ts";
import { readWriterRequests, requestTitle, WRITER_REQUEST_FILE, writerRequestId } from "./writer-requests.ts";
import type { Asked } from "./writer-requests.types.ts";

const HOUR_MS = 60 * 60 * 1000;
const RUNS_READ_AT_ONCE = 8;

/**
 * Everything unsettled that the daily cap governs. What it does not govern is settled on the way.
 * @param state the pass
 */
export async function gatherPending(state: PassState): Promise<Pending[]> {
  const pending: Pending[] = await dueDetectors(state);
  const bound: Bound<PendingFinding>[] = [];
  const runsRead = await filesOf(runsOf(state));
  for (const { run, found, requested } of runsRead) pending.push(...(await pendingFindings(state, { run, found }, bound)), ...(await pendingRequests(state, { run, requested })));
  await sendElsewhere(state, bound);
  return pending;
}

/**
 * What the files of `runs` hold, read off the board's thread, at most {@link RUNS_READ_AT_ONCE} runs at once, and answered in the order of `runs`: the findings are filed in that order.
 * @param runs the runs whose files are read
 */
async function filesOf(runs: readonly Run[]): Promise<RunFiles[]> {
  const read: RunFiles[] = [];
  for (let from = 0; from < runs.length; from += RUNS_READ_AT_ONCE) {
    read.push(...(await Promise.all(runs.slice(from, from + RUNS_READ_AT_ONCE).map(async (run) => ({ run, found: await readFindings(run.dir, run.key), requested: await readWriterRequests(run.dir, run.key) })))));
  }
  return read;
}

/**
 * The detector items that are due and are this board's to file, the oldest first.
 * @param state the pass
 */
async function dueDetectors(state: PassState): Promise<PendingDetector[]> {
  const due = state.candidates.filter(({ id }) => isDue(state, id)).map((candidate) => detectorOf(state, candidate)).toSorted((a, b) => a.since - b.since);
  const mine: PendingDetector[] = [];
  for (const each of due) if (!(await didSendIfMoved(state, each))) mine.push(each);
  return mine;
}

/**
 * Whether the item `id` has been held for longer than the setting's hours and nothing leaves it alone.
 * @param state the pass
 * @param id the item's id
 */
function isDue(state: PassState, id: string): boolean {
  const first = firstSeen(state.ledger, id);
  return first !== undefined && state.at - first > state.ctx.settings.filing.afterHours * HOUR_MS && !state.isDone(id) && !state.isResting(id);
}

/**
 * The detector item `candidate`, as a pending filing. It ranks as a defect.
 * @param state the pass
 * @param candidate the item
 */
function detectorOf(state: PassState, candidate: Candidate): PendingDetector {
  const { id, kind, target } = candidate;
  const title = titleOf(candidate);
  return { kind: "detector", id, title, runKey: null, target, severity: "defect", since: firstSeen(state.ledger, id) ?? state.at, released: state.marked.released.has(id),
    filing: { title, description: descriptionOf(candidate), who: "the board", decision: decisionOf(kind) } };
}

/**
 * Send the due item `item` to the board that owns its repository, or hold it, when this board holds that repository because it moved (HEY-217): true when it did.
 * @param state the pass
 * @param item a detector item that is due
 */
function didSendIfMoved(state: PassState, item: PendingDetector): Promise<boolean> {
  const { id, title, filing, since } = item;
  return didFileMovedItem(state.movedPass(), state.ctx.store.get(), { id, runKey: null, title, filing, since, item: state.candidates.find((candidate) => candidate.id === id), unconfirmed: state.ledger.unconfirmed?.[id] });
}

/**
 * The runs whose files are read: those on the queue, then those that left it with something still held and unsettled.
 * @param state the pass
 */
function runsOf(state: PassState): Run[] {
  const { entries } = state.ctx.store.get();
  const queued = new Set(entries.map(({ ticket }) => ticket.key));
  const waiting = [...state.marked.lastHeld, ...releasedDrops(state)];
  const left = waiting.flatMap(({ id, runKey }) => (runKey === null || queued.has(runKey) || state.isDone(id) ? [] : [runKey]));
  const runOf = (key: string, entry?: Entry): Run => ({ key, entry, dir: ticketDirectory(state.ctx.settings, key) });
  return [...entries.map((entry) => runOf(entry.ticket.key, entry)), ...[...new Set(left)].map((key) => runOf(key))];
}

/** The findings a decision dropped that a person has released since, as `state` has them (HEY-324): their runs' files are read again, whether or not the run is on the queue. */
const releasedDrops = (state: PassState): readonly ReleasedDrop[] =>
  declinedIn(state.ledger.dropped ?? {}).filter(([id]) => state.marked.released.has(id)).map(([id, { runKey }]) => ({ id, runKey }));

/**
 * Whether the filing `id` of `run` is still to be settled: of a run that left the queue, only what the last pass held or a person released from the dropped is.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param id the filing's id
 */
const isOpen = (state: PassState, run: Run, id: string): boolean => !state.isDone(id) && (run.entry !== undefined || lastHeldAs(state, id) !== undefined || releasedDrops(state).some((each) => each.id === id));

/**
 * The entry of `id` in the last pass's held filings, if it was held.
 * @param state the pass
 * @param id the filing's id
 */
const lastHeldAs = (state: PassState, id: string): HeldEntry | undefined => state.marked.lastHeld.find((entry) => entry.id === id);

/**
 * Since when the filing `id` has waited: as the last pass held it, else since its run wrote the file, else now.
 * @param state the pass
 * @param id the filing's id
 * @param path the run's file
 */
const sinceOf = async (state: PassState, id: string, path: string): Promise<number> => lastHeldAs(state, id)?.since ?? Math.min((await writtenAt(path)) ?? state.at, state.at);

/**
 * The findings of `run` that the cap governs, with a line said for each thing in its file that was not read.
 * @param state the pass
 * @param file the run's file as read
 * @param file.run a run on the queue, or one that left it with something held
 * @param file.found what its findings file holds
 * @param bound where the findings bound for another board are collected
 */
async function pendingFindings(state: PassState, file: Pick<RunFiles, "run" | "found">, bound: Bound<PendingFinding>[]): Promise<PendingFinding[]> {
  const { run } = file;
  const { findings, skipped, unread } = file.found;
  for (const line of skipped) state.say(`board filing: ${line}`);
  if (unread === true) holdUnread(state, run, FOUND_PREFIX);
  const read = await Promise.all(onceEach(findings, ({ title }) => title).map(async (found) => ({ found, finding: await findingOf(state, run, found) })));
  const open = read.filter(({ finding }) => isOpen(state, run, finding.id));
  const pending: PendingFinding[] = [];
  for (const { found, finding } of open) if (!(await didSettleAside(state, { run, found, finding, bound }))) pending.push(finding);
  return pending;
}

/**
 * `items`, each once by `nameOf`: a worker that wrote one twice asked for one. PURE.
 * @param items what a run's file lists
 * @param nameOf what tells two apart
 */
const onceEach = <Item>(items: readonly Item[], nameOf: NameOf<Item>): Item[] => new Map(items.map((item) => [nameOf(item), item])).values().toArray();

/**
 * Hold again what the last pass held of `run`, whose file cannot be read now: once its run has left the queue, the held filings are the only record of it.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param prefix what the ids of the file's filings start with
 */
function holdUnread(state: PassState, run: Run, prefix: string): void {
  const held = state.marked.lastHeld.filter(({ id, runKey }) => runKey === run.key && id.startsWith(prefix) && !state.isDone(id));
  for (const entry of held) holdAgain(state, entry, "no board action: the file of its run cannot be read now, and is read again at each pass");
}

/**
 * Hold `entry` as the last pass held it, with its reason.
 * @param state the pass
 * @param entry what the last pass held
 * @param act what acts on it now
 */
function holdAgain(state: PassState, entry: HeldEntry, act: string): void {
  const { id, since, ...meta } = entry;
  const last = state.signals.find(({ kind, target }) => kind === "filing-held" && target === id);
  state.holdAside(id, { key: null, since, reason: last?.reason ?? `${whyWords(meta.why, meta.escalation)}: ${meta.title}`, act }, meta);
}

/**
 * The finding `found` of `run`, as a pending filing.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param found the finding
 */
async function findingOf(state: PassState, run: Run, found: Finding): Promise<PendingFinding> {
  const id = `${FOUND_PREFIX}${run.key}:${findingHash(found.title)}`;
  return { kind: "finding", id, title: found.title, runKey: run.key, since: await sinceOf(state, id, join(run.dir, FOUND_FILE)), released: state.marked.released.has(id), filing: filingOfFinding(run.key, found), exempt: isExempt(found), ...severityField(found.severity) };
}

/**
 * The finding `found` of the run `runKey`, as the filing it is. PURE.
 * @param runKey the run's ticket key
 * @param found the finding
 */
function filingOfFinding(runKey: string, found: Finding): Filing {
  const severity = found.severity === undefined ? "" : `Severity: ${found.severity}\n\n`;
  return { title: found.title, description: `${found.description}\n\n${severity}${foundByLine(runKey)}\n`, who: `${runKey}'s worker`, decision: `filed by ${runKey}'s worker: found outside its Region` };
}

/**
 * Settle the finding `read` when the cap does not govern it, answering whether it did. The escalation rule comes before every other.
 * @param state the pass
 * @param read the finding
 */
async function didSettleAside(state: PassState, read: Read): Promise<boolean> {
  const { found, finding } = read;
  if (found.escalation !== null && !finding.released) return didHoldEscalated(state, finding, found.escalation);
  if (await didGather(state, read)) return true;
  if (found.single !== undefined && found.existing === null && !finding.released) return didSettleSingle(state, read, found.single);
  return (await didSettleElsewhere(state, read)) || didSettleOwn(state, read);
}

/**
 * Settle the finding `read`, which is this board's, when the cap does not govern it, answering whether it did.
 * @param state the pass
 * @param read the finding
 */
async function didSettleOwn(state: PassState, read: Read): Promise<boolean> {
  const { found, finding } = read;
  if (state.isResting(finding.id)) return didHoldResting(state, finding);
  if (found.existing !== null) {
    await relateOrRetry(state, finding, found.existing);
    return true;
  }
  return !finding.released && didDropIfHappened(state, read);
}

/**
 * Hold `finding`, which is in an escalation item's area, for a person.
 * @param state the pass
 * @param finding what the pass would file
 * @param escalation the item's id
 */
function didHoldEscalated(state: PassState, finding: PendingFinding, escalation: string): true {
  const { id, title, runKey, since, severity } = finding;
  const act = "a person decides whether it is filed: filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it; or remove the finding from found-on-path.json in the run's folder";
  const meta: HeldMeta = { title, runKey, why: "escalation", escalation, ...severityField(severity) };
  state.holdAside(id, { key: null, since, reason: `${runKey}'s worker found "${title}" in the escalation list's ${escalation} area: a person decides`, act }, meta);
  return true;
}

/**
 * Settle the finding `read` when a rule gathers it, answering whether one does.
 * @param state the pass
 * @param read the finding
 */
async function didGather(state: PassState, read: Read): Promise<boolean> {
  const match = await gatheredMatch(state, read);
  return match !== undefined && didSettleGathered(state, read, match);
}

/**
 * The rule that gathers the finding `read`, with the repositories it was matched by, or undefined. One a person released, one that names a ticket and one whose send to another board is unconfirmed are not gathered. The repository the
 * finding names decides which it is about, else any its run worked in; a run off the queue no longer says them all, so what the last pass gathered keeps its own.
 * @param state the pass
 * @param read the finding
 */
async function gatheredMatch(state: PassState, read: Read): Promise<Match | undefined> {
  const { run, found, finding } = read;
  const { filing, clones } = state.ctx.settings;
  if (filing.gather === undefined || isBeyondRules(state, read)) return undefined;
  const kept = run.entry === undefined ? (lastHeldAs(state, finding.id)?.repositories ?? []) : [];
  const repositories = found.repository === undefined ? [...new Set([...reposOf(state, run), ...kept])] : [found.repository];
  const ownership = { queue: state.ctx.store.get(), clones, origins: await warmOrigins(clones, state.ctx.deps.originRun) };
  const rule = ruleFor(filing.gather, { title: found.title, description: found.description, repositories }, (repository) => currentRepositoryOf(repository, ownership));
  return rule === undefined ? undefined : { rule: rule.name, repositories };
}

/**
 * Whether no rule may gather the finding `read`: a person released it, it names a ticket, or its send to another board is unconfirmed.
 * @param state the pass
 * @param read the finding
 * @param read.found the finding as its run wrote it
 * @param read.finding the finding as the pass would file it
 */
const isBeyondRules = (state: PassState, { found, finding }: Read): boolean => finding.released === true || found.existing !== null || state.ledger.unconfirmed?.[finding.id] !== undefined;

/**
 * Settle the finding `read`, which a rule gathers: dropped once the step it asks for has happened, else held, never to be filed by the pass. Always true.
 * @param state the pass
 * @param read the finding
 * @param match the rule, and the repositories it was matched by
 */
async function didSettleGathered(state: PassState, read: Read, match: Match): Promise<true> {
  if (await didDropIfHappened(state, read)) return true;
  const { id, title, runKey, since, severity } = read.finding;
  const act = "one ticket for the rule settles several: filing_merge(ids, into: \"<ticket key>\"); filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it";
  const meta: HeldMeta = { title, runKey, why: "gathered", escalation: null, ...severityField(severity), ...match };
  state.holdAside(id, { key: null, since, reason: `${runKey}'s worker found "${title}": ${whyWords("gathered", null)} (${match.rule})`, act }, meta);
  return true;
}

/**
 * Settle the finding `read`, which names no rule and was seen once, on a `single` page or reading: dropped once the step it asks for has happened, else held for a person. Always true.
 * @param state the pass
 * @param read the finding
 * @param single what it was seen on
 */
async function didSettleSingle(state: PassState, read: Read, single: Single): Promise<true> {
  if (await didDropIfHappened(state, read)) return true;
  const { id, title, runKey, since, severity } = read.finding;
  const why = `one-${single}` as const;
  const act = "a person decides whether it is filed: filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it";
  const meta: HeldMeta = { title, runKey, why, escalation: null, ...severityField(severity) };
  state.holdAside(id, { key: null, since, reason: `${runKey}'s worker found "${title}": ${whyWords(why, null)}`, act }, meta);
  return true;
}

/**
 * Settle the finding `read` when it is not this board's to file: sent to the board that owns its repository, or held. The repository the finding names decides, so a run that left the queue can still be answered
 * for; one that names none goes by the repositories its run worked in, which a run off the queue no longer says, so what was held as moved stays held as it was.
 * @param state the pass
 * @param read the finding
 */
async function didSettleElsewhere(state: PassState, read: Read): Promise<boolean> {
  const { run, found, finding } = read;
  const sent = state.ledger.unconfirmed?.[finding.id];
  if (sent !== undefined) holdUnconfirmed(state.movedPass(), finding, sent);
  if (sent !== undefined) return true;
  const named = await namedOwner(state, found);
  if (named !== undefined) return didSettleNamed(state, read, named);
  if (run.entry === undefined) return isKeptMoved(state, finding);
  const moved = movedRepositoryOf(run.entry, state.ctx.store.get());
  return moved === undefined ? false : didSettleForOther(state, read, () => { read.bound.push({ moved, finding }); });
}

/**
 * Whose repository `found` is about: the one its worker gave, else the one repository of another board its title names. Undefined when neither says.
 * @param state the pass
 * @param found the finding
 */
async function namedOwner(state: PassState, found: Finding): Promise<Named | undefined> {
  const read = state.movedPass().owning.read();
  const [only, ...others] = namedRepositories(found.title, read);
  const repository = found.repository ?? (others.length === 0 ? only : undefined);
  if (repository === undefined) return undefined;
  const { clones } = state.ctx.settings;
  const owner = repositoryOwner(repository, { queue: state.ctx.store.get(), read, clones, origins: await warmOrigins(clones, state.ctx.deps.originRun) });
  return { repository, owner, refusal: read.refusal };
}

/**
 * Settle the finding `read`, whose repository is known by name, answering false for one of this board's, which goes on to be filed here. Another board's or an unknown one is settled as {@link settleForOther} does.
 * @param state the pass
 * @param read the finding
 * @param named the repository, and whose it is
 */
async function didSettleNamed(state: PassState, read: Read, named: Named): Promise<boolean> {
  const { finding } = read;
  const { owner } = named;
  if (owner.kind === "own") return false;
  return didSettleForOther(state, read, () => {
    if (owner.kind === "elsewhere") read.bound.push({ moved: owner.target, finding });
    else holdUnowned(state, finding, named);
  });
}

/**
 * Settle the finding `read`, which is not this board's to file: dropped once the step it asks for has happened, unless a person released it, else settled by `settle`. Always true.
 * @param state the pass
 * @param read the finding
 * @param settle what collects it to be sent, or holds it
 */
async function didSettleForOther(state: PassState, read: Read, settle: Settle): Promise<true> {
  if (read.finding.released || !(await didDropIfHappened(state, read))) settle();
  return true;
}

/**
 * Hold `finding`, about a repository that is not this board's and that no connection lists.
 * @param state the pass
 * @param finding what the pass would file
 * @param named the repository it is about
 */
function holdUnowned(state: PassState, finding: PendingFinding, named: Named): void {
  const { repository, refusal } = named;
  const reason = `${finding.runKey}'s worker found "${finding.title}" in ${repository}, which is neither one of this board's nor in any connection's repos: not filed on this board`;
  const act = `${ownerWanted(repository, refusal)} and the board files it there on its next pass, or drop it with filing_dismiss`;
  state.holdAside(finding.id, { key: null, since: finding.since, reason, act }, movedMeta(finding));
}

/**
 * Hold `finding` again when the last pass held it as moved, answering whether it did. The board cannot send it any more, so a person does.
 * @param state the pass
 * @param finding a finding of a run that left the queue
 */
function isKeptMoved(state: PassState, finding: PendingFinding): boolean {
  const last = lastHeldAs(state, finding.id);
  if (last?.why !== "moved") return false;
  holdAgain(state, { ...last, since: finding.since }, "its run has left the queue, so the board does not send it: file it by hand on the board that owns the repository, then dismiss it here with filing_dismiss");
  return true;
}

/**
 * Hold `filing`, which the pass leaves alone for a while after a try that failed.
 * @param state the pass
 * @param filing the finding or request
 */
function didHoldResting(state: PassState, filing: PendingFinding | PendingRequest): true {
  const { id, title, runKey, since, severity } = filing;
  state.holdForRetry({ id, title, runKey, since, reason: `not filed at the last try, and tried again within 30 min: ${title} (from ${runKey})`, ...severityField(severity) });
  return true;
}

/**
 * Drop the finding `read` when the step it asks for has happened, recording why, and answer whether it did.
 * @param state the pass
 * @param read the finding
 */
async function didDropIfHappened(state: PassState, read: Read): Promise<boolean> {
  const { run, found, finding } = read;
  const runLog = state.ctx.store.get().runLog ?? {};
  const reads = { runLog, codeHost: state.ctx.codeHost, toolRoot: () => toolPinOf(state.ctx).toolRoot };
  const reason = await happenedWords(reads, found, reposOf(state, run));
  if (reason === null) return false;
  state.record((ledger) => withDropped(ledger, finding.id, { at: state.at, reason, title: found.title, runKey: run.key }));
  state.say(`board filing: dropped ${finding.id}: ${reason}`);
  return true;
}

/**
 * The repositories `run` worked in: what its entry says, and those of the pull requests its log holds, which are left once it is off the queue.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 */
function reposOf(state: PassState, run: Run): string[] {
  const pulls = (state.ctx.store.get().runLog?.[run.key] ?? []).flatMap((event) => (event.kind === "pr-opened" || event.kind === "merged" ? [repositorySlugOf(event.url) ?? ""] : []));
  const named = run.entry === undefined ? [] : reposOfEntry({ ...run.entry, repos: run.entry.repos ?? [] });
  return [...named, ...pulls].filter((repository) => repository !== "");
}

/**
 * The requests of `run` to the ticket writer that are unsettled, with a line said for each thing in its file that was not read. A machine with no `tickets.writer` has none, and says so.
 * @param state the pass
 * @param file the run's file as read
 * @param file.run a run on the queue, or one that left it with something held
 * @param file.requested what its requests file holds
 */
async function pendingRequests(state: PassState, file: Pick<RunFiles, "run" | "requested">): Promise<PendingRequest[]> {
  const { run } = file;
  const { requests, skipped, unread } = file.requested;
  for (const line of skipped) state.say(`board filing: ${line}`);
  if (unread === true) holdUnread(state, run, WRITER_REQUEST_PREFIX);
  const open = onceEach(requests, (request) => request).map((request) => ({ id: writerRequestId(run.key, request), key: run.key, request })).filter(({ id }) => isOpen(state, run, id));
  if (state.ctx.settings.writer !== null) return Promise.all(open.map((asked) => requestOf(state, run, asked)));
  if (open.length > 0) holdUnwritten(state, open);
  return [];
}

/**
 * Say that `open` cannot be queued, and hold again those of `open` that the last pass held, on a machine that names no `tickets.writer` now: a request that a person may have released is not forgotten.
 * @param state the pass
 * @param open the unsettled requests of a run, at least one
 */
function holdUnwritten(state: PassState, open: readonly Asked[]): void {
  state.say(`board filing: ${open[0].key} asked for tickets to be written, and this machine names no tickets.writer: nothing is queued`);
  for (const { id } of open) {
    const last = lastHeldAs(state, id);
    if (last !== undefined) holdAgain(state, { ...last, why: "writer" }, "no board action: this machine names no tickets.writer, which queues it");
  }
}

/**
 * The request `asked` of `run`, as a pending filing. It ranks as a follow-up.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param asked the request
 */
async function requestOf(state: PassState, run: Run, asked: Asked): Promise<PendingRequest> {
  const since = await sinceOf(state, asked.id, join(run.dir, WRITER_REQUEST_FILE));
  return { kind: "request", id: asked.id, title: requestTitle(asked.request), runKey: run.key, severity: "follow-up", since, released: state.marked.released.has(asked.id), asked };
}
