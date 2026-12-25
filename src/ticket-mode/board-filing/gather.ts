// @ts-check
/**
 * What a filing pass finds unsettled (HEY-265): the detector items that are due, the findings and writer requests of the runs on the queue, and those of runs that left it, as long as the last pass held them. What the daily cap does not
 * govern is settled here and not answered: a finding in an escalation item's area is held for a person before any other rule, one about another board's repository goes to that board or is held, one that names a ticket is related to that ticket, and one
 * whose step has happened is dropped. A run that left the queue is also read when a person released a finding of it that a decision dropped (HEY-324).
 */
import { join } from "node:path";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { reposOfEntry } from "../repo-holds/holds.ts";
import { movedRepositoryOf, ownerWanted } from "../repo-holds/owning-board.ts";
import { namedRepositories, repositoryOwner } from "../repo-holds/repository-owner.ts";
import type { Elsewhere, RepositoryOwner } from "../repo-holds/repository-owner.types.ts";
import { warmOrigins } from "../reviewer-port/reviewer-port.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { declinedIn } from "./descent/declined.ts";
import { isExempt } from "./descent/exempt.ts";
import { foundByLine } from "./descent/line.ts";
import { type Candidate, decisionOf, descriptionOf, titleOf } from "./detectors.ts";
import { type Finding, findingHash, FOUND_FILE, readFindings, writtenAt } from "./found.ts";
import { happenedWords } from "./happened-step.ts";
import type { HeldEntry, HeldMeta } from "./held.ts";
import { whyWords } from "./held-words.ts";
import { FOUND_PREFIX, firstSeen, withDropped, WRITER_REQUEST_PREFIX } from "./ledger.ts";
import { fileMovedFinding, fileMovedItem, holdUnconfirmed, movedMeta } from "./moved.ts";
import type { PassState } from "./pass-state.ts";
import { type Filing, type Pending, type PendingDetector, type PendingFinding, type PendingRequest, severityField } from "./pending.ts";
import { relateOrRetry } from "./settle-group.ts";
import { type Asked, readWriterRequests, requestTitle, WRITER_REQUEST_FILE, writerRequestId } from "./writer-requests.ts";

const HOUR_MS = 60 * 60 * 1000;

/** A run whose files are read: its ticket's key and folder, and its entry, undefined once it has left the queue. */
type Run = Readonly<{ key: string; dir: string; entry: Entry | undefined }>;

/**
 * Everything unsettled that the daily cap governs. What it does not govern is settled on the way.
 * @param state the pass
 */
export async function gatherPending(state: PassState): Promise<Pending[]> {
  const pending: Pending[] = await dueDetectors(state);
  for (const run of runsOf(state)) pending.push(...(await pendingFindings(state, run)), ...pendingRequests(state, run));
  return pending;
}

/**
 * The detector items that are due and are this board's to file, the oldest first.
 * @param state the pass
 */
async function dueDetectors(state: PassState): Promise<PendingDetector[]> {
  const due = state.candidates.filter(({ id }) => isDue(state, id)).map((candidate) => detectorOf(state, candidate)).sort((a, b) => a.since - b.since);
  const mine: PendingDetector[] = [];
  for (const each of due) if (!(await sendIfMoved(state, each))) mine.push(each);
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
function sendIfMoved(state: PassState, item: PendingDetector): Promise<boolean> {
  const { id, title, filing, since } = item;
  return fileMovedItem(state.movedPass(), state.ctx.store.get(), { id, runKey: null, title, filing, since, item: state.candidates.find((candidate) => candidate.id === id), unconfirmed: state.ledger.unconfirmed?.[id] });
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
  const runOf = (key: string, entry?: Entry): Run => ({ key, entry, dir: ticketDir(state.ctx.settings, key) });
  return [...entries.map((entry) => runOf(entry.ticket.key, entry)), ...[...new Set(left)].map((key) => runOf(key))];
}

/** The findings a decision dropped that a person has released since, as `state` has them (HEY-324): their runs' files are read again, whether or not the run is on the queue. */
const releasedDrops = (state: PassState): readonly Readonly<{ id: string; runKey: string }>[] =>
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
const sinceOf = (state: PassState, id: string, path: string): number => lastHeldAs(state, id)?.since ?? Math.min(writtenAt(path) ?? state.at, state.at);

/**
 * The findings of `run` that the cap governs, with a line said for each thing in its file that was not read.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 */
async function pendingFindings(state: PassState, run: Run): Promise<PendingFinding[]> {
  const { findings, skipped, unread } = readFindings(run.dir, run.key);
  skipped.forEach((line) => state.say(`board filing: ${line}`));
  if (unread === true) holdUnread(state, run, FOUND_PREFIX);
  const open = onceEach(findings, ({ title }) => title).map((found) => ({ found, finding: findingOf(state, run, found) })).filter(({ finding }) => isOpen(state, run, finding.id));
  const pending: PendingFinding[] = [];
  for (const { found, finding } of open) if (!(await settleAside(state, { run, found, finding }))) pending.push(finding);
  return pending;
}

/**
 * `items`, each once by `nameOf`: a worker that wrote one twice asked for one. PURE.
 * @param items what a run's file lists
 * @param nameOf what tells two apart
 */
const onceEach = <Item>(items: readonly Item[], nameOf: (item: Item) => string): Item[] => [...new Map(items.map((item) => [nameOf(item), item])).values()];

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
function findingOf(state: PassState, run: Run, found: Finding): PendingFinding {
  const id = `${FOUND_PREFIX}${run.key}:${findingHash(found.title)}`;
  return { kind: "finding", id, title: found.title, runKey: run.key, since: sinceOf(state, id, join(run.dir, FOUND_FILE)), released: state.marked.released.has(id), filing: filingOfFinding(run.key, found), exempt: isExempt(found), ...severityField(found.severity) };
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

/** A finding as its run wrote it, and as the pass would file it. */
type Read = Readonly<{ run: Run; found: Finding; finding: PendingFinding }>;

/**
 * Settle the finding `read` when the cap does not govern it, answering whether it did. The escalation rule comes before every other.
 * @param state the pass
 * @param read the finding
 */
async function settleAside(state: PassState, read: Read): Promise<boolean> {
  const { found, finding } = read;
  if (found.escalation !== null && !finding.released) return holdEscalated(state, finding, found.escalation);
  if (await settleElsewhere(state, read)) return true;
  if (state.isResting(finding.id)) return holdResting(state, finding);
  if (found.existing !== null) return relateOrRetry(state, finding, found.existing).then(() => true);
  return !finding.released && dropIfHappened(state, read);
}

/**
 * Hold `finding`, which is in an escalation item's area, for a person.
 * @param state the pass
 * @param finding what the pass would file
 * @param escalation the item's id
 */
function holdEscalated(state: PassState, finding: PendingFinding, escalation: string): true {
  const { id, title, runKey, since, severity } = finding;
  const act = "a person decides whether it is filed: filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it; or remove the finding from found-on-path.json in the run's folder";
  const meta: HeldMeta = { title, runKey, why: "escalation", escalation, ...severityField(severity) };
  state.holdAside(id, { key: null, since, reason: `${runKey}'s worker found "${title}" in the escalation list's ${escalation} area: a person decides`, act }, meta);
  return true;
}

/**
 * Settle the finding `read` when it is not this board's to file: sent to the board that owns its repository, or held. The repository the finding names decides, so a run that left the queue can still be answered
 * for; one that names none goes by the repositories its run worked in, which a run off the queue no longer says, so what was held as moved stays held as it was.
 * @param state the pass
 * @param read the finding
 */
async function settleElsewhere(state: PassState, read: Read): Promise<boolean> {
  const { run, found, finding } = read;
  const sent = state.ledger.unconfirmed?.[finding.id];
  if (sent !== undefined) holdUnconfirmed(state.movedPass(), finding, sent);
  if (sent !== undefined) return true;
  const named = await namedOwner(state, found);
  if (named !== undefined) return settleNamed(state, read, named);
  if (run.entry === undefined) return keepMoved(state, finding);
  const moved = movedRepositoryOf(run.entry, state.ctx.store.get());
  return moved === undefined ? false : settleForOther(state, read, () => sendFinding(state, finding, moved));
}

/** The repository a finding is about, whose it is, and why the connections file was refused, or null. */
type Named = Readonly<{ repository: string; owner: RepositoryOwner; refusal: string | null }>;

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
async function settleNamed(state: PassState, read: Read, named: Named): Promise<boolean> {
  const { finding } = read;
  const { owner } = named;
  if (owner.kind === "own") return false;
  return settleForOther(state, read, async () => (owner.kind === "elsewhere" ? sendFinding(state, finding, owner.target) : holdUnowned(state, finding, named)));
}

/**
 * Settle the finding `read`, which is not this board's to file: dropped once the step it asks for has happened, unless a person released it, else settled by `settle`. Always true.
 * @param state the pass
 * @param read the finding
 * @param settle what sends or holds it
 */
async function settleForOther(state: PassState, read: Read, settle: () => Promise<void>): Promise<true> {
  if (read.finding.released || !(await dropIfHappened(state, read))) await settle();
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
 * Send `finding` to the board that owns its repository, unless the last try was a short while ago, and hold it when that board has not taken it.
 * @param state the pass
 * @param finding what the pass would file
 * @param moved the repository, and the name its board is found by
 */
async function sendFinding(state: PassState, finding: PendingFinding, moved: Elsewhere): Promise<void> {
  if (!state.isResting(finding.id)) await fileMovedFinding(state.movedPass(), moved, finding);
  if (!state.isDone(finding.id) && !state.isAside(finding.id)) holdRefused(state, finding, moved.movedTo);
}

/**
 * Hold `finding`, which the board that owns its repository refused or could not be reached for, so that it is still known once its run has left the queue.
 * @param state the pass
 * @param finding what the pass would file
 * @param movedTo the repository, as `owner/name`
 */
function holdRefused(state: PassState, finding: PendingFinding, movedTo: string): void {
  const reason = `${finding.runKey}'s worker found "${finding.title}": the board that owns ${movedTo} did not take it at the last try`;
  state.holdAside(finding.id, { key: null, since: finding.since, reason, act: "no board action: the board sends it again" }, movedMeta(finding));
}

/**
 * Hold `finding` again when the last pass held it as moved, answering whether it did. The board cannot send it any more, so a person does.
 * @param state the pass
 * @param finding a finding of a run that left the queue
 */
function keepMoved(state: PassState, finding: PendingFinding): boolean {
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
function holdResting(state: PassState, filing: PendingFinding | PendingRequest): true {
  const { id, title, runKey, since, severity } = filing;
  state.holdForRetry({ id, title, runKey, since, reason: `not filed at the last try, and tried again within 30 min: ${title} (from ${runKey})`, ...severityField(severity) });
  return true;
}

/**
 * Drop the finding `read` when the step it asks for has happened, recording why, and answer whether it did.
 * @param state the pass
 * @param read the finding
 */
async function dropIfHappened(state: PassState, read: Read): Promise<boolean> {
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
  return [...named, ...pulls].filter((repo) => repo !== "");
}

/**
 * The requests of `run` to the ticket writer that are unsettled, with a line said for each thing in its file that was not read. A machine with no `tickets.writer` has none, and says so.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 */
function pendingRequests(state: PassState, run: Run): PendingRequest[] {
  const { requests, skipped, unread } = readWriterRequests(run.dir, run.key);
  skipped.forEach((line) => state.say(`board filing: ${line}`));
  if (unread === true) holdUnread(state, run, WRITER_REQUEST_PREFIX);
  const open = onceEach(requests, (request) => request).map((request) => ({ id: writerRequestId(run.key, request), key: run.key, request })).filter(({ id }) => isOpen(state, run, id));
  if (state.ctx.settings.writer !== null) return open.map((asked) => requestOf(state, run, asked));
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
function requestOf(state: PassState, run: Run, asked: Asked): PendingRequest {
  const since = sinceOf(state, asked.id, join(run.dir, WRITER_REQUEST_FILE));
  return { kind: "request", id: asked.id, title: requestTitle(asked.request), runKey: run.key, severity: "follow-up", since, released: state.marked.released.has(asked.id), asked };
}
