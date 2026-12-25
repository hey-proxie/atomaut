// @ts-check
/**
 * The hand-off of a ticketless pull request to a ticket (HEY-157). The ticketless-pulls sweep (`sweep.ts`) reads each open pull request of a watched repository that no ticket holds. When one of the two cases of `hand-off.ts`
 * (changes requested at its head, or approved and conflicting) has held at an unchanged head for longer than the limit the card uses, the board FILES a ticket for it through `fileWith`, the write `file_ticket` and board filing use, and QUEUES the
 * ticket through `ctx.deps.queueWritten`, the check `POST /api/queue` runs. The pull request then gets no `ticketless-pull` card and no `stalled` card while its hand-off stands. A card is raised only when the board cannot file the ticket or cannot queue it.
 *
 * NEVER A SECOND TICKET FOR ONE PULL REQUEST AND HEAD. The ledger (`hand-off-ledger.ts`) is written with the ticket's key before the queue is asked, so a crash between the two cannot file again; a search of the tracker for the hand-off line
 * finds the ticket when the ledger file is lost; and a pull request whose hand-off ticket is on the queue gets no hand-off at a later head, since that run is already working on its branch.
 */
import { escapeRegExp } from "../../lib/escape-regexp.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { loadLedger, filedToday } from "../board-filing/ledger.ts";
import type { QueuedWritten } from "../pool/pool-seams.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import { movedRepoOfRepository } from "../repo-holds/owning-board.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { filingRoom } from "../tracker-upkeep/filing-room.ts";
import { loadUpkeep } from "../tracker-upkeep/state.ts";
import { noteFiled, noteRefused } from "../tracker-upkeep/sweep.ts";
import { fileWith } from "../board-routes/tracker-write-route.ts";
import type { TrackerWriteDependencies } from "../board-routes/tracker-write-route.types.ts";
import type { FailedHandOff } from "./detect.ts";
import { type HandOffCase, type HandOffRead, handOffCase, handOffLine, handOffTicket, isDue } from "./hand-off.ts";
import { type HandOff, type HandOffLedger, filedOnDayOf, handOffId, isHandedOff, isQuiet, kept, loadHandOffs, saveHandOffs, seen, withKey, withQueued, withRefusal } from "./hand-off-ledger.ts";

const SHORT_HEAD = 7;

/** How long the board leaves a pull request alone after the tracker refused its ticket (30 minutes, as board filing does: this module does not import that one, since it and the write route import each other). */
const RETRY_MS = 30 * 60 * 1000;

/**
 * What a pull request comes to: `none` when no case is due (its signal is written as before), `handed` when a ticket holds it (no signal), `unknown` when something could not be read or searched (nothing is filed this sweep, and the last signal stands),
 * or the words of why the board could not hand it off, which its card carries.
 */
export type HandOffAnswer = "none" | "handed" | "unknown" | Readonly<{ failed: FailedHandOff }>;

/** A pull request's hand-off in progress: its id in the ledger, what was read of it, its case, and since when (ms) the case holds. */
type Act = Readonly<{ id: string; read: HandOffRead; found: HandOffCase; since: number }>;

/** What a search of the tracker for a hand-off line comes to: the key of a ticket that names it, none, or (said) that the tracker could not be asked. */
type Named = string | null | "unknown";

/** One sweep's hand-offs: the ledger as it stands, and the ids of the cases the sweep saw. */
export class HandOffs {
  private ledger: HandOffLedger;
  private readonly ids = new Set<string>();
  private unseen = false;
  private readonly ctx: PoolContext;

  private constructor(ctx: PoolContext, ledger: HandOffLedger) {
    this.ctx = ctx;
    this.ledger = ledger;
  }

  /**
   * The hand-offs of one sweep of `ctx`'s board, or null (said in the board's log) when the ledger cannot be read: the sweep then hands off nothing and writes its signals as before.
   * @param ctx the board
   */
  static open(ctx: PoolContext): HandOffs | null {
    try {
      return new HandOffs(ctx, loadHandOffs(ctx.settings.stateDir));
    } catch (err) {
      log(`ticketless: the board's hand-offs of pull requests cannot be read, so it hands off none (${messageOf(err)})`);
      return null;
    }
  }

  /** Say that the sweep could not read every pull request: it then drops nothing it did not see, since a case it could not look at is not gone. */
  keepUnseen(): void {
    this.unseen = true;
  }

  /** Close the sweep: drop what it no longer sees (all of it seen, unless {@link HandOffs.keepUnseen} was said) and write the ledger. */
  close(): void {
    const seenIds = this.unseen ? new Set(Object.keys(this.ledger)) : this.ids;
    saveHandOffs(this.ctx.settings.stateDir, kept(this.ledger, seenIds, this.ctx.now()));
  }

  /**
   * What the hand-off of the pull request `read` comes to.
   * @param read the pull request as read
   */
  async answer(read: HandOffRead): Promise<HandOffAnswer> {
    if (isHandedOff(this.ctx, this.ledger, read.url)) return "handed";
    if (this.isOfMovedRepository(read.url)) return "none";
    const found = handOffCase(read);
    return found === null ? "none" : this.dueCase(read, found);
  }

  /** Whether the pull request at `url` is in a repository the board holds because it moved (HEY-217): it is not handed off here unless a hand-off of it has begun, which carries on, since a ticket filed and queued on this board would be on the wrong one, and its `ticketless-pull` item is sent to the board that owns it. */
  private isOfMovedRepository(url: string): boolean {
    const repository = repositorySlugOf(url);
    const begun = Object.keys(this.ledger).some((id) => id.startsWith(`${url}@`));
    return !begun && repository !== null && movedRepoOfRepository(this.ctx.store.get(), repository) !== undefined;
  }

  /** Note the case `found` of the pull request `read`, and settle it when it is due. */
  private async dueCase(read: HandOffRead, found: HandOffCase): Promise<HandOffAnswer> {
    const id = handOffId(read.url, found.head);
    this.ids.add(id);
    this.ledger = seen(this.ledger, id, { kind: found.kind, at: this.ctx.now() });
    const since = found.kind === "changes-requested" ? found.reviewedAt : this.ledger[id]!.firstSeen;
    return isDue(since, this.ctx.now()) ? this.settle({ id, read, found, since }) : "none";
  }

  /** Carry on from where the ledger says `act` stands: queue a ticket filed, leave a refused filing alone until its time, or file. */
  private async settle(act: Act): Promise<HandOffAnswer> {
    const entry = this.ledger[act.id]!;
    if (entry.key !== null) return this.resume(act, entry.key, entry);
    const quiet = isQuiet(this.ledger, act.id, this.ctx.now());
    return quiet ? failure(act, `the board could not file a ticket for it: ${entry.refused ?? "refused"}`) : this.fileIt(act);
  }

  /** Queue the ticket `key` filed for `act` and kept in `entry`, unless it was queued already and its run is over. */
  private async resume(act: Act, key: string, entry: HandOff): Promise<HandOffAnswer> {
    if (!entry.queued) return this.queueIt(act, key);
    return failure(act, `the board handed it to ${key} at this head, and that run is over without a change`);
  }

  /** File the ticket for `act` unless a guard rail holds it or the tracker already has it, then queue it. */
  private async fileIt(act: Act): Promise<HandOffAnswer> {
    const held = this.heldWords();
    if (held === "unknown") return "unknown";
    if (held !== null) return failure(act, held);
    const named = await namedBy(this.ctx.source, handOffLine(act.read.url, act.found.head));
    if (named === "unknown") return "unknown";
    return named === null ? this.file(act) : this.keep(act, named);
  }

  /** Why the board may not file a ticket now, as the start of a card's act, null when it may, or unknown (said) when its own filing records cannot be read. */
  private heldWords(): string | null | "unknown" {
    try {
      return this.heldReason();
    } catch (err) {
      log(`ticketless: the board's filing records cannot be read, so it hands off none (${messageOf(err)})`);
      return "unknown";
    }
  }

  /** Why the board may not file a ticket now: the tracker or the queue cannot be written, the tracker has no room left under its limit, or the day's cap is reached. THROWS when the filing ledger or the upkeep's record cannot be read. */
  private heldReason(): string | null {
    const { source, deps } = this.ctx;
    if (source.createTicket === undefined) return "the board could not file a ticket for it: this instance's tracker cannot file tickets";
    if (deps.queueWritten === undefined || deps.runChoice === undefined) return "the board could not queue a ticket for it: this board cannot queue what it files";
    if (filingRoom(loadUpkeep(this.ctx.settings.stateDir)) === 0) return "the board could not file a ticket for it: the tracker is near or at its issue limit";
    return this.capWords();
  }

  /** Why the day's cap holds the filing back, or null when it does not: the tickets the board filed today and the hand-offs together reach `tickets.filing.dailyCap`. THROWS when the filing ledger cannot be read. */
  private capWords(): string | null {
    const { settings, now } = this.ctx;
    const filed = filedToday(loadLedger(settings.stateDir), now()) + filedOnDayOf(this.ledger, now());
    return filed >= settings.filing.dailyCap ? `the board could not file a ticket for it: held by the daily cap of ${settings.filing.dailyCap} agent-filed tickets` : null;
  }

  /** File the ticket for `act` through the write `file_ticket` makes, and queue it; a refusal is kept with its words and a time before which the board does not try again. */
  private async file(act: Act): Promise<HandOffAnswer> {
    const [status, answer] = await fileWith(this.writeDeps(), { ...handOffTicket(act.read, act.found), priority: "none", parent: null, who: "the board" });
    if (status !== 200) return this.refused(act, (answer as { error: string }).error);
    return this.keep(act, (answer as { key: string }).key);
  }

  /** Keep the tracker's refusal `words` for `act`, and answer the card's. */
  private refused(act: Act, words: string): HandOffAnswer {
    this.record(withRefusal(this.ledger, act.id, { words, retryAt: this.ctx.now() + RETRY_MS }));
    return failure(act, `the board could not file a ticket for it: ${words}`);
  }

  /** Record the ticket `key` for `act` on disk at once, before the queue is asked, then queue it. */
  private async keep(act: Act, key: string): Promise<HandOffAnswer> {
    this.record(withKey(this.ledger, act.id, { key, at: this.ctx.now() }));
    return this.queueIt(act, key);
  }

  /** The write's seams: the tracker, the clock and the tracker-full report, as the write route has them. */
  private writeDeps(): TrackerWriteDependencies {
    const { source, now, settings: { stateDir } } = this.ctx;
    return { source, now, noteRefused: (words) => noteRefused(stateDir, words, now()), noteFiled: () => noteFiled(stateDir) };
  }

  /** Queue the ticket `key` of `act` on the saved choice, unplanned: its body holds its own steps and a time budget. A refusal is kept and tried again at the next sweep, with the same key. */
  private async queueIt(act: Act, key: string): Promise<HandOffAnswer> {
    const { queueWritten, runChoice } = this.ctx.deps;
    if (queueWritten === undefined || runChoice === undefined) return this.queueRefused(act, key, "this board cannot queue what it files");
    const refusal = await refusalOf(queueWritten, [key], { ...runChoice(), plan: false });
    return refusal === null ? this.queued(act, key) : this.queueRefused(act, key, refusal);
  }

  /** Record that the ticket `key` of `act` is queued, and say so in the board's log. */
  private queued(act: Act, key: string): HandOffAnswer {
    this.record(withQueued(this.ledger, act.id));
    log(`ticketless: handed ${pullLabel(act.read.url)} at ${act.found.head.slice(0, SHORT_HEAD)} to ${key} (${act.found.kind}), queued`);
    return "handed";
  }

  /** Keep the `words` of a refused queue add on the entry of `act`, with no wait: the next sweep queues the same `key`. */
  private queueRefused(act: Act, key: string, words: string): HandOffAnswer {
    this.record(withRefusal(this.ledger, act.id, { words, retryAt: null }));
    return failure(act, `the board filed ${key} but could not queue it: ${words}`);
  }

  /** Hold `ledger` as the sweep's, and write it at once. */
  private record(ledger: HandOffLedger): void {
    this.ledger = ledger;
    saveHandOffs(this.ctx.settings.stateDir, ledger);
  }
}

/** The answer that the board could not hand `act`'s pull request off, for `words`: a conflict card also carries since when the conflict has held. PURE. */
const failure = (act: Act, words: string): HandOffAnswer => ({ failed: { words, conflictSince: act.found.kind === "conflict" ? act.since : null } });

/**
 * The key of an open ticket of `source` that names `line`, null when none does and the tracker has nothing to search with, or unknown when it cannot be asked.
 * @param source the tracker
 * @param line the hand-off line
 */
async function namedBy(source: TicketSource, line: string): Promise<Named> {
  if (source.search === undefined) return null;
  return searchFor(source, line);
}

/** The key of an open ticket of `source` that names `line` as a whole, null when none does, or unknown (said) when the tracker cannot be searched: nothing is filed then, and the next sweep asks again. */
async function searchFor(source: TicketSource, line: string): Promise<Named> {
  try {
    const found = await source.search!(line);
    return found.find(({ title, description }) => doesNameLine(`${title}\n${description}`, line))?.key ?? null;
  } catch (err) {
    log(`ticketless: the tracker could not be searched for ${JSON.stringify(line)}, so nothing is filed for it this sweep: ${messageOf(err)}`);
    return "unknown";
  }
}

/** Whether `text` names `line` as a whole, not as the start or end of a longer run of the characters a key or an address is made of. PURE. */
const doesNameLine = (text: string, line: string): boolean => new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(line)}(?![A-Za-z0-9_-])`).test(text);

/**
 * The words of why the queue did not take `keys` on `after`, or null when it did. A refusal and a throw both come to words.
 * @param queueWritten the board's queue add
 * @param keys the tickets to queue
 * @param after what they are queued on
 */
async function refusalOf(queueWritten: NonNullable<PoolContext["deps"]["queueWritten"]>, keys: readonly string[], after: QueueAfter): Promise<string | null> {
  try {
    return refusedWords(await queueWritten(keys, after, () => true));
  } catch (err) {
    return messageOf(err).split("\n")[0] ?? "";
  }
}

/** The words of why `result` queued none, or null when it queued some. PURE. */
function refusedWords(result: QueuedWritten): string | null {
  if ("refused" in result) return result.refused;
  return result.queued === 0 ? "the queue added none" : null;
}
