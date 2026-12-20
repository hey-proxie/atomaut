// @ts-check
/**
 * The board-filing source of the board's signals (A11-554): the board files a ticket for what it would otherwise leave until a person notices. Each tracker refresh, after the other sources have written their signals, it runs
 * one pass over two kinds of candidate and files each through `fileWith`, the write `file_ticket` makes (`../tracker-write-route.ts`): the ticket label, the Decisions line naming the filer and the tracker-full report come with it.
 *
 * 1. THE BOARD'S DETECTORS. A `workflow-not-starting`, `ticketless-pull` or `stalled` signal (`detectors.ts`) that a pass has seen for longer than `tickets.filing.afterHours` (6 by default), with no ticket naming its target, is filed
 *    once. "No ticket" is the ledger (`ledger.ts`: not filed here in the last 7 days), then the tracker's open tickets that name the target, then its tickets closed in the last 7 days that name it. A search that fails is an
 *    unknown, not a clear: nothing is filed for it this pass, and the next pass asks again. A `stalled` item that names a ticket (a run, or a pull request a run holds) is about a ticket the tracker already has, so it is never filed (`detectors.ts`): a stalled pull request that no ticket holds is.
 * 2. THE WORKERS' FINDINGS. A worker that finds a defect outside its ticket's Region writes `found-on-path.json` in its ticket's folder (`found.ts`), and the board files it, relates it to the worker's ticket, and never lets the
 *    worker call the tracker. A finding that names an existing ticket is related to it instead, and one that names an escalation item is held. A finding of a run whose repository moved (HEY-138) is never filed or related here: it is
 *    filed on the board that owns the repository (`../repo-holds/owning-board.ts`), or held while no connection names that board.
 * 3. THE WORKERS' REQUESTS TO THE TICKET WRITER (HEY-161): each entry of a run's `writer-request.json` (`writer-requests.ts`) is queued once as a quick, auto-placed request, through the same hold (`agent-hold.ts`) as the tickets above.
 *
 * GUARD RAILS, for what this board's own tracker is given. At most `tickets.filing.dailyCap` tickets a UTC day, the board's and the workers' together, and the agents' ticket-writer requests (10 by default). A finding in the escalation list's areas, a candidate past the cap and every candidate while the tracker is
 * near or at its issue limit (A11-535's `tracker-full` signal) are not filed: each is a `filing-held` signal, which `needs_attention` lists, and an entry of `held-filings.json` (`held.ts`), which the filing routes and tools list. NOTHING FILED IS EVER QUEUED OR MOVED: the operator run (A11-555) or a person queues it.
 *
 * A PERSON'S MARKS (HEY-160). The filing routes only write `filing-marks.json` (`marks.ts`); the pass is the one filer, and reads the marks once, when it starts. A dismissed filing is neither filed nor held. A released one, and one a
 * merge named as the target, is filed past the daily cap (not past a full tracker), and counted. A merged one is filed as the other, or as the ticket it names, with a line for it in the description and the run's ticket related.
 * A finding whose group-mate (`groupHeld`) is already filed is related to that ticket and not filed again.
 */
import { join } from "node:path";
import { boardKeyPath } from "../board-key.ts";
import { loadSignals, type BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool-context.ts";
import { log, messageOf } from "../pool-state.ts";
import { readChoice } from "../read-routes.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { movedRepoOf, owningBoardDeps, type OwningBoardDeps } from "../repo-holds/owning-board.ts";
import { ticketDir } from "../ticket-paths.ts";
import { noteFiled, noteRefused } from "../tracker-upkeep/sweep.ts";
import { fileWith, LIMIT_REFUSAL, type TrackerWriteDeps } from "../tracker-write-route.ts";
import { agentFilingHold, type HoldReason, isTrackerFull } from "./agent-hold.ts";
import { agentRequestsToday } from "./agent-requests.ts";
import { coveredBy } from "./covering.ts";
import { type Candidate, candidatesOf, decisionOf, descriptionOf, titleOf } from "./detectors.ts";
import { type Finding, findingHash, readFindings } from "./found.ts";
import { groupMatesOf, type HeldEntry, type HeldMeta } from "./held.ts";
import { alsoFoundLines, type Marked, readMarked, runOf, writeHeld } from "./held-pass.ts";
import { isTicketKey } from "./marks.ts";
import { fileMovedFinding, fileMovedItem, holdUnconfirmed, type MovedPass } from "./moved.ts";
import { FOUND_PREFIX, type FilingLedger, firstSeen, isFiled, isQuiet, loadLedger, observed, quietedUntil, saveLedger, withFiled } from "./ledger.ts";
import { type AgentQueue, queueRunRequests, type RequestsPass } from "./writer-requests.ts";

const HOUR_MS = 60 * 60 * 1000;
/** How long a pass leaves an item alone after a search found it covered, or the tracker refused it: a lasting duplicate is not searched for at every refresh. */
export const QUIET_MS = 30 * 60 * 1000;

/** What acts on a ticket held by a guard rail: nothing the board does until the rail lifts, or a person's release. */
const HELD_ACT = "no board action: it is filed on a later day, or once the tracker has room, if it still holds; or file it by hand";

/** Where a line of the pass is said: the board's log unless a test replaces it. */
type Say = (line: string) => void;

/** What a ticket is filed with, beyond what every filing shares: its title and description, who it is filed as and the Decisions entry's text. */
type Filing = Readonly<{ title: string; description: string; who: string; decision: string }>;

/** What {@link FilingPass.fileUnlessCovered} is asked: the id, the text a search looks for, the filing, and what is done with a ticket that covers it. */
type Ask = Readonly<{ id: string; text: string; filing: Filing; onCovered: (key: string) => Promise<void> }>;

/** The boards whose pass is running now: a refresh that starts while the last one's pass is still filing leaves it to finish, rather than file a second time beside it. */
const running = new WeakSet<PoolContext>();
/** The lines each board has said, so a failure that lasts is said once, not at every refresh. */
const said = new WeakMap<PoolContext, Set<string>>();

/**
 * One filing pass of `ctx`'s board, unless one is running already or its tracker cannot file and search. A pass that fails (the ledger or the signals cannot be read) is said through `say`, files nothing it could not check, and is
 * tried again at the next refresh.
 * @param ctx the board
 * @param say where a line is said, the board's log unless a test replaces it
 * @param owning how the board that owns a moved repository is found and reached
 */
export async function syncBoardFiling(ctx: PoolContext, say: Say = log, owning: OwningBoardDeps = owningBoardOf(ctx)): Promise<void> {
  if (ctx.source.createTicket === undefined || ctx.source.search === undefined || running.has(ctx)) return;
  running.add(ctx);
  await runPass(ctx, once(ctx, say), owning).catch((err: unknown) => say(`board filing: the pass failed: ${messageOf(err)}`)).finally(() => running.delete(ctx));
}

/**
 * How `ctx`'s board finds and reaches the board that owns a moved repository.
 * @param ctx the board
 */
const owningBoardOf = (ctx: PoolContext): OwningBoardDeps => owningBoardDeps({ port: ctx.settings.port, keyPath: boardKeyPath(ctx.settings.stateDir) });

/**
 * One pass: the detector items, then the workers' findings, then the ledger and the held signals written, whatever failed.
 * @param ctx the board
 * @param say where a line is said
 * @param owning how the board that owns a moved repository is reached
 */
async function runPass(ctx: PoolContext, say: Say, owning: OwningBoardDeps): Promise<void> {
  const pass = new FilingPass(ctx, say, owning);
  try {
    await pass.run();
  } finally {
    pass.saveLedger();
  }
}

/**
 * `say`, but a line `ctx`'s board has said before is not said again.
 * @param ctx the board
 * @param say where a line is said
 */
function once(ctx: PoolContext, say: Say): Say {
  const lines = said.get(ctx) ?? new Set<string>();
  said.set(ctx, lines);
  return (line) => {
    if (lines.size >= 500) lines.clear();
    if (!lines.has(line)) say(line);
    lines.add(line);
  };
}

/**
 * The finding `found` of the run `runKey`, as the filing it is.
 * @param runKey the run's ticket key
 * @param found the finding
 */
const filingOfFinding = (runKey: string, found: Finding): Filing => ({
  title: found.title, description: `${found.description}\n\nFound by ${runKey}'s worker outside its ticket's Region.\n`, who: `${runKey}'s worker`, decision: `filed by ${runKey}'s worker: found outside its Region`,
});

/**
 * The detector item `candidate`, as the filing it is.
 * @param candidate the item
 */
const filingOfCandidate = (candidate: Candidate): Filing => ({ title: titleOf(candidate), description: descriptionOf(candidate), who: "the board", decision: decisionOf(candidate.kind) });

/** One pass of a board: the ledger as it stands, whether the tracker is full, and the signals held so far. It files, relates and holds, and records each at once. */
class FilingPass {
  private ledger: FilingLedger;
  private full: boolean;
  private readonly holds: BoardSignal[] = [];
  private readonly entries: HeldEntry[] = [];
  private readonly marked: Marked;
  private readonly candidates: readonly Candidate[];
  private readonly loaded: FilingLedger;
  private readonly signals: readonly BoardSignal[];
  private readonly ctx: PoolContext;
  private readonly say: Say;
  private readonly at: number;
  private readonly owning: OwningBoardDeps;

  /**
   * A pass of `ctx`'s board at its clock's time, from its signals, its ledger and the person's marks. THROWS when any cannot be read.
   * @param ctx the board
   * @param say where a line is said
   * @param owning how the board that owns a moved repository is reached
   */
  constructor(ctx: PoolContext, say: Say, owning: OwningBoardDeps) {
    this.ctx = ctx;
    this.say = say;
    this.owning = owning;
    this.at = ctx.now();
    this.signals = loadSignals(ctx.settings.stateDir);
    this.candidates = candidatesOf(this.signals);
    this.loaded = loadLedger(ctx.settings.stateDir);
    this.ledger = observed(this.loaded, this.candidates.map(({ id }) => id), this.at);
    this.full = isTrackerFull(this.signals);
    this.marked = readMarked(ctx.settings.stateDir);
  }

  /** The detector items, then the findings, then the held signals written: a pass that fails part way leaves the last pass's held signals as they were. */
  async run(): Promise<void> {
    await this.fileCandidates();
    await this.fileFindings();
    await this.settleMerged();
    writeHeld(this.ctx.settings.stateDir, this.marked, { before: this.signals, signals: this.holds, entries: this.entries });
  }

  /** The ledger written, when it changed. */
  saveLedger(): void {
    if (JSON.stringify(this.loaded) !== JSON.stringify(this.ledger)) saveLedger(this.ctx.settings.stateDir, this.ledger);
  }

  /** Each detector item, the oldest first, filed or held when it is due. */
  private async fileCandidates(): Promise<void> {
    const oldestFirst = [...this.candidates].sort((a, b) => (firstSeen(this.ledger, a.id) ?? this.at) - (firstSeen(this.ledger, b.id) ?? this.at));
    for (const candidate of oldestFirst) await this.fileCandidate(candidate);
  }

  /** Each finding in the files of the runs on the queue, filed, related or held. */
  private async fileFindings(): Promise<void> {
    for (const entry of this.ctx.store.get().entries) await this.fileRunFindings(entry);
  }

  /**
   * The detector item `candidate`, filed when a pass has held it for the setting's hours, nothing covers it and no guard rail holds it.
   * @param candidate the item
   */
  private async fileCandidate(candidate: Candidate): Promise<void> {
    if (this.isDue(candidate.id)) await this.fileDue(candidate);
  }

  /**
   * Hold the due item `candidate` when a guard rail does, else file it unless a ticket covers it.
   * @param candidate the item
   */
  private async fileDue(candidate: Candidate): Promise<void> {
    if (await this.sendIfMoved(candidate)) return;
    const why = this.holdReason(candidate.id);
    const title = titleOf(candidate);
    if (why !== null) return this.hold(candidate.id, { key: null, since: firstSeen(this.ledger, candidate.id) ?? null, reason: `${why.text}: would file ${title}`, act: HELD_ACT }, { title, runKey: null, why: why.why, escalation: null });
    await this.fileUnlessCovered({ id: candidate.id, text: candidate.target, filing: this.withAlso(candidate.id, filingOfCandidate(candidate)), onCovered: async () => this.hush(candidate.id) });
  }

  /** Send the due item `candidate` to the board that owns its repository, or hold it, when this board holds that repository because it moved (HEY-217): true when it did. */
  private sendIfMoved(candidate: Candidate): Promise<boolean> {
    return fileMovedItem(this.movedPass(), this.ctx.store.get(), { id: candidate.id, runKey: null, title: titleOf(candidate), filing: this.withAlso(candidate.id, filingOfCandidate(candidate)), item: candidate, unconfirmed: this.ledger.unconfirmed?.[candidate.id] });
  }

  /**
   * Whether the item `id` has been held for longer than the setting's hours and nothing leaves it alone: it is not filed already, and not quiet.
   * @param id the item's id
   */
  private isDue(id: string): boolean {
    const first = firstSeen(this.ledger, id);
    return first !== undefined && this.at - first > this.ctx.settings.filing.afterHours * HOUR_MS && !this.isSettled(id);
  }

  /**
   * Whether the ledger has `id` filed, a person dismissed it or merged it into another filing, or the pass leaves it alone for now.
   * @param id the item's or finding's id
   */
  private isSettled(id: string): boolean {
    return isFiled(this.ledger, id, this.at) || isQuiet(this.ledger, id, this.at) || id in this.marked.marks.dismissed || id in this.marked.marks.merged;
  }

  /**
   * Why a ticket may not be filed now, or null when it may: the tracker is full, or the day's cap (the tickets filed and the agent requests queued, `agent-hold.ts`) is reached, which a person's release of `id` lifts.
   * @param id the item's or finding's id
   */
  private holdReason(id: string): HoldReason | null {
    const { dailyCap } = this.ctx.settings.filing;
    return agentFilingHold({ ledger: this.ledger, requestedToday: agentRequestsToday(this.ctx.settings.stateDir, this.at), trackerFull: this.full, dailyCap: this.marked.released.has(id) ? Infinity : dailyCap, now: this.at });
  }

  /**
   * Add a `filing-held` signal about `id`, and its entry in the held filings.
   * @param id the item's or finding's id
   * @param held what it says: the run it is for (null for the board), since when, why and what acts on it
   * @param meta what the held filing is: its title, the run that found it, why it is held and the escalation item it names
   */
  private hold(id: string, held: Pick<BoardSignal, "key" | "since" | "reason" | "act">, meta: HeldMeta): void {
    this.holds.push({ kind: "filing-held", ...held, target: id });
    this.entries.push({ id, ...meta, since: held.since });
  }

  /**
   * `filing` with a line in its description for each filing a person merged into `id`: what it was found as, and by whom.
   * @param id the item's or finding's id
   * @param filing what is filed
   */
  private withAlso(id: string, filing: Filing): Filing {
    const lines = alsoFoundLines(this.marked, id);
    return lines.length === 0 ? filing : { ...filing, description: `${filing.description.trimEnd()}\n\n${lines.join("\n")}\n` };
  }

  /**
   * Leave `id` alone for {@link QUIET_MS}.
   * @param id the item's or finding's id
   */
  private hush(id: string): void {
    this.ledger = quietedUntil(this.ledger, id, this.at + QUIET_MS);
  }

  /**
   * File what `ask` names unless a ticket covers its text, which its `onCovered` is told. Answers the key filed, or null when nothing was: a ticket covers it, the tracker could not be searched, or it refused.
   * @param ask what to file, and what to do when a ticket covers it
   */
  private async fileUnlessCovered(ask: Ask): Promise<string | null> {
    const covering = await coveredBy({ source: this.ctx.source, at: this.at }, this.say, ask.text);
    if (covering.state === "covered") return ask.onCovered(covering.key).then(() => null);
    return covering.state === "clear" ? this.fileFor(ask.id, ask.filing) : null;
  }

  /**
   * File `filing` for `id` through the write `file_ticket` makes: the key filed, recorded at once, or null when the tracker refused.
   * @param id the item's or finding's id
   * @param filing what to file
   */
  private async fileFor(id: string, filing: Filing): Promise<string | null> {
    const [status, answer] = await fileWith(this.depsOf(), { ...filing, priority: "none", parent: null });
    return status === 200 ? this.recorded(id, (answer as { key: string }).key) : this.refused(id, (answer as { error: string }).error);
  }

  /** The write's seams: the tracker, the clock and the tracker-full report, as the write route has them. */
  private depsOf(): TrackerWriteDeps {
    const { source, now, settings: { stateDir } } = this.ctx;
    return { source, now, noteRefused: (message) => noteRefused(stateDir, message, now()), noteFiled: () => noteFiled(stateDir) };
  }

  /**
   * Record the ticket `key` filed for `id`, in the ledger on disk too, and say so.
   * @param id the item's or finding's id
   * @param key the ticket filed
   */
  private recorded(id: string, key: string): string {
    this.ledger = withFiled(this.ledger, id, { key, now: this.at, counted: true });
    saveLedger(this.ctx.settings.stateDir, this.ledger);
    this.say(`board filing: filed ${key} for ${id}`);
    return key;
  }

  /**
   * Say that the tracker refused to file `id` with `error`, and leave it alone for a while. A refusal for the plan's limit holds the rest of the pass.
   * @param id the item's or finding's id
   * @param error the tracker's words
   */
  private refused(id: string, error: string): null {
    this.full = this.full || LIMIT_REFUSAL.test(error);
    this.notFiled(id, error);
    return null;
  }

  /**
   * Say that `id` was not filed, for `why`, and leave it alone for a while.
   * @param id the item's or finding's id
   * @param why the refusing board's or tracker's words
   */
  private notFiled(id: string, why: string): void {
    this.say(`board filing: ${id} was not filed: ${why}`);
    this.hush(id);
  }

  /**
   * Each finding of the file of the run `entry`, and a line for each thing in it that was dropped.
   * @param entry the run
   */
  private async fileRunFindings(entry: Entry): Promise<void> {
    const { key } = entry.ticket;
    const { findings, skipped } = readFindings(ticketDir(this.ctx.settings, key), key);
    skipped.forEach((line) => this.say(`board filing: ${line}`));
    for (const finding of findings) await this.fileFinding(entry, finding);
    queueRunRequests(this.requestsPass(), ticketDir(this.ctx.settings, key), key);
  }

  /** What the pass lends to the queueing of a run's requests to the ticket writer (`writer-requests.ts`). */
  private requestsPass(): RequestsPass {
    const { settings, store, wake } = this.ctx;
    const queue: AgentQueue = { settings, store, choice: () => readChoice(join(settings.stateDir, "tickets", "choice.json")), now: () => this.at, wake: () => wake.run() };
    return { say: this.say, queue, ledger: () => this.ledger, trackerFull: () => this.full, isSettled: (id) => this.isSettled(id), isReleased: (id) => this.marked.released.has(id),
      hold: (id, reason, meta) => this.hold(id, { key: null, since: null, reason, act: HELD_ACT }, meta), record: (change) => this.record(change) };
  }

  /**
   * The finding `found` of the worker of the run `entry`: held when it names an escalation item; sent to the board that owns the run's repository when that moved; related to the ticket it names; else filed or held, and related to
   * the run's ticket. Recorded in the ledger by (run, title), so the next pass does nothing for it.
   * @param entry the run
   * @param found the finding
   */
  private async fileFinding(entry: Entry, found: Finding): Promise<void> {
    const runKey = entry.ticket.key;
    const id = `${FOUND_PREFIX}${runKey}:${findingHash(found.title)}`;
    if (this.isSettled(id)) return;
    if (found.escalation !== null && !this.marked.released.has(id)) return this.holdEscalated(id, runKey, found);
    const run = { id, runKey, title: found.title, filing: filingOfFinding(runKey, found) };
    const sent = this.ledger.unconfirmed?.[id];
    if (sent !== undefined) return holdUnconfirmed(this.movedPass(), run, sent);
    const moved = movedRepoOf(entry, this.ctx.store.get());
    if (moved !== undefined) return fileMovedFinding(this.movedPass(), moved, run);
    await this.fileOnThisBoard(id, runKey, found);
  }

  /**
   * File the finding unless a ticket already answers it here: it names one, or a search finds one.
   * @param id the finding's id
   * @param runKey the run's ticket key
   * @param found the finding
   */
  private async fileOnThisBoard(id: string, runKey: string, found: Finding): Promise<void> {
    if (found.existing !== null) return this.relate(id, runKey, found.existing);
    const sibling = this.filedSibling(id);
    if (sibling !== null) return this.relate(id, runKey, sibling);
    await this.fileOrHold(id, runKey, found);
  }

  /**
   * The ticket filed for another finding of `id`'s group in the last held filings, when there is one: the same defect found by another worker is related to it, not filed again.
   * @param id the finding's id
   */
  private filedSibling(id: string): string | null {
    const filed = groupMatesOf(this.marked.lastHeld, id).find((mate) => isFiled(this.ledger, mate, this.at));
    return filed === undefined ? null : this.ledger.filed[filed].key;
  }

  /** Each filing a person merged into another, once the other is filed (or when it is a ticket's key): recorded with that key, and its run's ticket related to it. */
  private async settleMerged(): Promise<void> {
    for (const [member, into] of Object.entries(this.marked.marks.merged)) await this.settleMember(member, into);
  }

  /**
   * The filing `member`, merged into `into`: recorded with the ticket `into` is or was filed as, and its run's ticket related to it, unless that ticket does not exist yet or `member` is recorded already.
   * @param member the merged filing's id
   * @param into the id or the ticket's key it was merged into
   */
  private async settleMember(member: string, into: string): Promise<void> {
    const key = isTicketKey(into) ? into : this.ledger.filed[into]?.key;
    if (key === undefined || isFiled(this.ledger, member, this.at)) return;
    const run = runOf(member);
    if (run === null) this.ledger = withFiled(this.ledger, member, { key, now: this.at, counted: false });
    else await this.relate(member, run, key);
  }

  /** What the filing of a moved repository's findings acts on: this pass. */
  private movedPass(): MovedPass {
    return { owning: this.owning, say: this.say, hold: (id, held, meta) => this.hold(id, held, meta), notFiled: (id, why) => this.notFiled(id, why),
      record: (change) => this.record(change), at: this.at };
  }

  /**
   * Change the ledger and write it at once, so what was sent elsewhere is not forgotten by a pass that fails later.
   * @param change the new ledger from the pass's
   */
  private record(change: (ledger: FilingLedger) => FilingLedger): void {
    this.ledger = change(this.ledger);
    saveLedger(this.ctx.settings.stateDir, this.ledger);
  }

  /**
   * Hold the finding `found` of `runKey`'s worker, which is in an escalation item's area.
   * @param id the finding's id
   * @param runKey the run's ticket key
   * @param found the finding
   */
  private holdEscalated(id: string, runKey: string, found: Finding): void {
    const reason = `${runKey}'s worker found "${found.title}" in the escalation list's ${found.escalation} area: a person decides`;
    const act = "a person decides whether it is filed: filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it; or remove the finding from found-on-path.json in the run's folder";
    this.hold(id, { key: null, since: null, reason, act }, { title: found.title, runKey, why: "escalation", escalation: found.escalation });
  }

  /**
   * Hold the finding `found` when a guard rail does, else file it unless a ticket covers it, and relate what was filed to the run's ticket.
   * @param id the finding's id
   * @param runKey the run's ticket key
   * @param found the finding
   */
  private async fileOrHold(id: string, runKey: string, found: Finding): Promise<void> {
    const why = this.holdReason(id);
    if (why !== null) return this.hold(id, { key: null, since: null, reason: `${why.text}: would file ${found.title} (found by ${runKey}'s worker)`, act: HELD_ACT }, { title: found.title, runKey, why: why.why, escalation: null });
    const key = await this.fileUnlessCovered({ id, text: found.title, filing: this.withAlso(id, filingOfFinding(runKey, found)), onCovered: (covering) => this.relate(id, runKey, covering) });
    if (key !== null) await this.linkRelated(key, runKey);
  }

  /**
   * Relate `from` to `to` for the finding `id`, and record `to` as its ticket, so nothing is filed for it; a relation the tracker refuses is said and tried again later.
   * @param id the finding's id
   * @param from the run's ticket key
   * @param to the ticket that covers the finding
   */
  private async relate(id: string, from: string, to: string): Promise<void> {
    if (!(await this.linkRelated(from, to))) return this.hush(id);
    this.ledger = withFiled(this.ledger, id, { key: to, now: this.at, counted: false });
  }

  /**
   * Whether `from` is now related to `to`: a tracker that cannot relate tickets is said, and counts as related, so a finding is not looked at again for it.
   * @param from the ticket the relation is made on
   * @param to the other ticket
   */
  private async linkRelated(from: string, to: string): Promise<boolean> {
    if (this.ctx.source.link === undefined) return this.cannotRelate(from, to);
    return this.tryLink(from, to);
  }

  /**
   * Relate `from` to `to` through the tracker, answering whether it did.
   * @param from the ticket the relation is made on
   * @param to the other ticket
   */
  private async tryLink(from: string, to: string): Promise<boolean> {
    try {
      await this.ctx.source.link!(from, to, "related");
      return true;
    } catch (err) {
      return this.linkFailed(from, to, err);
    }
  }

  /**
   * Say that the tracker refused to relate `from` to `to`, and answer false.
   * @param from the ticket the relation was to be made on
   * @param to the other ticket
   * @param err what the tracker answered
   */
  private linkFailed(from: string, to: string, err: unknown): boolean {
    this.say(`board filing: ${from} could not be related to ${to}: ${messageOf(err)}`);
    return false;
  }

  /**
   * Say that the tracker cannot relate tickets, and answer true: the finding is not looked at again for it.
   * @param from the ticket the relation was to be made on
   * @param to the other ticket
   */
  private cannotRelate(from: string, to: string): boolean {
    this.say(`board filing: this tracker cannot relate tickets, so ${from} is not related to ${to}`);
    return true;
  }
}
