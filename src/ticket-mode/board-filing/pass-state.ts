// @ts-check
/** What one filing pass knows and writes (`sweep.ts`): the board's signals, the ledger as it stands, the person's marks, the room left under the tracker's issue limit, and what the pass holds so far. Every change to the ledger goes through it. */
import { loadSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { OwningBoardDeps } from "../repo-holds/owning-board.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { filingRoom } from "../tracker-upkeep/filing-room.ts";
import { loadUpkeep } from "../tracker-upkeep/state.ts";
import { agentFilingHold, type HoldReason } from "./agent-hold.ts";
import { agentRequestsToday } from "./agent-requests.ts";
import { type Candidate, candidatesOf } from "./detectors.ts";
import type { HeldEntry, HeldMeta } from "./held.ts";
import { type Marked, readMarked, writeHeld } from "./held-pass.ts";
import { comparedAt, comparedOnly, type FilingLedger, isFiled, isQuiet, loadLedger, observed, quietedUntil, saveLedger } from "./ledger.ts";
import type { MovedPass } from "./moved.ts";

/** How long a pass leaves an item alone after a search found it covered, or the tracker refused it: a lasting duplicate is not searched for at every refresh. */
export const QUIET_MS = 30 * 60 * 1000;

/** What acts on a ticket held by a guard rail: nothing the board does until the rail lifts, or a person's release. */
const HELD_ACT = "no board action: it is filed on a later day, or once the tracker has room, if it still holds; or file it by hand";
/** What acts on a filing whose last try failed: the tracker did not take it, or the ticket writer had no room. */
const RETRY_ACTS = { retry: "no board action: the board tries it again", writer: "no board action: the board hands it to the ticket writer once that has room" } as const;

/** Where a line of the pass is said: the board's log unless a test replaces it. */
export type Say = (line: string) => void;

/** One thing a pass holds: its signal, and its entry in the held filings. */
type Hold = Readonly<{ signal: BoardSignal; entry: HeldEntry }>;

/** A filing as it is held: its id, title, run, severity and since when, and the words that say why. */
export type Holding = Pick<HeldEntry, "id" | "title" | "runKey" | "severity" | "since"> & Readonly<{ reason: string }>;

export class PassState {
  readonly ctx: PoolContext;
  readonly say: Say;
  readonly at: number;
  readonly marked: Marked;
  readonly signals: readonly BoardSignal[];
  readonly candidates: readonly Candidate[];
  private readonly owning: OwningBoardDeps;
  private readonly loaded: FilingLedger;
  private kept: FilingLedger;
  /** The tickets this pass has read, by key: each is read once. */
  private readonly tickets = new Map<string, Promise<Ticket | null>>();
  /** Whether the tracker refused a ticket of this pass for its plan's limit. */
  private refused = false;
  /** What the guard rails hold, in the order it is filed next. */
  private readonly drained: Hold[] = [];
  /** What the board tries again at a later pass, before anything the cap holds. */
  private readonly retried: Hold[] = [];
  /** What the cap does not govern: a person's decisions and moved findings. */
  private readonly aside: Hold[] = [];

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
    this.kept = observed(this.loaded, this.candidates.map(({ id }) => id), this.at);
    this.marked = readMarked(ctx.settings.stateDir);
  }

  /**
   * The ticket `key` as the tracker has it in this pass, or null when it has none. THROWS when the tracker cannot be asked.
   * @param key the ticket's key
   */
  readTicket(key: string): Promise<Ticket | null> {
    const read = this.tickets.get(key) ?? this.ctx.source.read(key);
    this.tickets.set(key, read);
    return read;
  }

  /** The ledger as the pass has it now. */
  get ledger(): FilingLedger {
    return this.kept;
  }

  /** Whether the tracker has no room left for an agent's ticket, by the upkeep's record as it is now (HEY-293): each filing and queued request is recorded there. THROWS when the record cannot be read. */
  get full(): boolean {
    return this.refused || filingRoom(loadUpkeep(this.ctx.settings.stateDir)) === 0;
  }

  /** The tracker refused a ticket for its plan's limit: nothing more is filed in this pass. */
  noteFull(): void {
    this.refused = true;
  }

  /**
   * The group that `id` stands for was compared with the tracker, which has no ticket for it.
   * @param id the group's id
   */
  noteCompared(id: string): void {
    this.kept = comparedAt(this.kept, id, this.at);
  }

  /** The held filings and their signals written, the next to be filed first, and the times of comparison of what is no longer held dropped. */
  writeHeld(): void {
    const holds = [...this.retried, ...this.drained, ...this.aside];
    const entries = holds.map(({ entry }) => entry);
    writeHeld(this.ctx.settings.stateDir, this.marked, { before: this.signals, signals: holds.map(({ signal }) => signal), entries });
    this.kept = comparedOnly(this.ledger, new Set(entries.map(({ id }) => id)));
  }

  /** The ledger written, when it changed. */
  saveLedger(): void {
    if (JSON.stringify(this.loaded) !== JSON.stringify(this.ledger)) saveLedger(this.ctx.settings.stateDir, this.ledger);
  }

  /** What the filing of a moved repository's findings acts on: this pass. */
  movedPass(): MovedPass {
    return { owning: this.owning, say: this.say, hold: (id, held, meta) => this.holdAside(id, held, meta), notFiled: (id, why) => this.notFiled(id, why), record: (change) => this.record(change), at: this.at };
  }

  /**
   * Say that `id` was not filed, for `why`, and leave it alone for a while.
   * @param id the item's or finding's id
   * @param why the refusing board's or tracker's words
   */
  notFiled(id: string, why: string): void {
    this.say(`board filing: ${id} was not filed: ${why}`);
    this.hush(id);
  }

  /**
   * Change the ledger and write it at once, so what was filed or sent is not forgotten by a pass that fails later.
   * @param change the new ledger from the pass's
   */
  record(change: (ledger: FilingLedger) => FilingLedger): void {
    this.kept = change(this.ledger);
    saveLedger(this.ctx.settings.stateDir, this.ledger);
  }

  /**
   * Whether nothing is left to do for `id`: the ledger has it filed, or dropped with no person's release since, or a person dismissed it or merged it into another filing.
   * @param id the item's or finding's id
   */
  isDone(id: string): boolean {
    const { dismissed, merged } = this.marked.marks;
    return isFiled(this.ledger, id, this.at) || (id in (this.ledger.dropped ?? {}) && !this.marked.released.has(id)) || id in dismissed || id in merged;
  }

  /**
   * Whether the pass leaves `id` alone for now, after a try that failed. A person's release since then ends the wait.
   * @param id the item's or finding's id
   */
  isResting(id: string): boolean {
    const releasedAt = this.marked.marks.released[id] ?? 0;
    return isQuiet(this.ledger, id, this.at) && releasedAt <= this.ledger.quiet[id] - QUIET_MS;
  }

  /**
   * Why a ticket may not be filed now, or null when it may: the tracker has no room, or the day's cap (the tickets filed and the agent requests queued, `agent-hold.ts`) is reached, which a person's release of `id` lifts.
   * @param id the item's or finding's id
   */
  holdReason(id: string): HoldReason | null {
    const { settings: { stateDir, filing } } = this.ctx;
    return agentFilingHold({ ledger: this.ledger, requestedToday: agentRequestsToday(stateDir, this.at), trackerFull: this.full, dailyCap: this.marked.released.has(id) ? Infinity : filing.dailyCap, now: this.at });
  }

  /**
   * Hold a filing that a guard rail stops, after the ones held before it: they are held in the order they are filed next.
   * @param holding the filing, and why it is held in words
   * @param why the guard rail
   */
  holdInOrder(holding: Holding, why: HoldReason["why"]): void {
    this.drained.push(holdOf(holding, why, HELD_ACT));
  }

  /**
   * Hold a filing whose last try failed, so that it is still listed, and still known once its run has left the queue.
   * @param holding the filing, and why it is held in words
   * @param why what did not take it: the tracker, or the ticket writer
   */
  holdForRetry(holding: Holding, why: keyof typeof RETRY_ACTS = "retry"): void {
    this.retried.push(holdOf(holding, why, RETRY_ACTS[why]));
  }

  /**
   * Hold `id` outside the order: the cap does not govern it.
   * @param id the item's or finding's id
   * @param held what the signal says: since when, why and what acts on it
   * @param meta what the held filing is
   */
  holdAside(id: string, held: Pick<BoardSignal, "key" | "since" | "reason" | "act">, meta: HeldMeta): void {
    this.aside.push({ signal: { kind: "filing-held", ...held, target: id }, entry: { id, ...meta, since: held.since } });
  }

  /**
   * Whether this pass holds `id` outside the order already.
   * @param id the item's or finding's id
   */
  isAside(id: string): boolean {
    return this.aside.some(({ entry }) => entry.id === id);
  }

  /**
   * Leave `id` alone for {@link QUIET_MS}.
   * @param id the item's or finding's id
   */
  hush(id: string): void {
    this.kept = quietedUntil(this.ledger, id, this.at + QUIET_MS);
  }
}

/**
 * `holding` as what a pass holds. PURE.
 * @param holding the filing, and why it is held in words
 * @param why the kind of hold
 * @param act what acts on it
 */
function holdOf(holding: Holding, why: HeldMeta["why"], act: string): Hold {
  const { reason, ...filing } = holding;
  return { signal: { kind: "filing-held", key: null, since: filing.since, reason, act, target: filing.id }, entry: { ...filing, why, escalation: null } };
}
