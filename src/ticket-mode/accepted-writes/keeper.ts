// @ts-check
/**
 * A write a tool waits on answers in time with what is true, and the board finishes what it accepted (HEY-272). The route is run as it is, so every check it makes is made again on each try and a write finished
 * late is still refused when it should be. The keeper only decides when to answer: with the route's own answer when it ends in time on anything but the tracker failing, else with 202 and a sentence, the work
 * going on. A kept write is on disk before that 202 is sent.
 */
import { isTransient } from "../outside-calls/outside-client.ts";
import { type Answer, type Body, Entry, type Tried } from "./entry.ts";
import { loadWrites, type SavedWrite, saveWrites } from "./record.ts";
import { type Watch, watched } from "./scope.ts";
import { signatureOf, type Write, writeOf } from "./writes.ts";

/** The waits before the first, second and third try again, in ms; every later one waits the last. */
export const TRY_WAITS_MS: readonly number[] = [5_000, 30_000, 120_000, 300_000];
/** How long after it was accepted a write is still tried. */
export const GIVE_UP_MS = 24 * 60 * 60_000;
/** How long the end of a write answered "not yet" is held for a repeat. */
export const HELD_MS = 60 * 60_000;
/** The least time before a filing is tried again, so the tracker's search has caught up with a ticket it may have filed. */
export const SEARCH_PAUSE_MS = 60_000;
/** The most a request may ask to wait before it is answered. */
const MOST_WITHIN_MS = 15_000;
const MS_PER_HOUR = 3_600_000;
const FAILED = 400;
const SERVICE_FAILED = 500;

export type KeeperDeps = Readonly<{
  /** Where the kept writes are saved. */
  path: string;
  /** Run the route a POST to `path` names. */
  run: (path: string, body: Body) => Promise<Answer>;
  now?: () => number;
  log?: (line: string) => void;
  waitsMs?: readonly number[];
  giveUpMs?: number;
  heldMs?: number;
  searchPauseMs?: number;
}>;

export type Keeper = Readonly<{
  /** Answer a POST to `path` within `withinMs`; undefined for a route that is not a write this keeps to a time. */
  answer: (path: string, body: Body, withinMs: number) => Promise<Answer> | undefined;
  /** Take up again the writes a stopped board had accepted and not finished. */
  resume: () => void;
}>;

/** Resolves after `ms`, holding no process open. */
const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms).unref(); });

/** What `answer` says went wrong. */
const errorOf = (answer: Answer): string => String((answer[1] as { error?: unknown })?.error ?? `the board answered ${answer[0]}`);

/** The part of the queue's view that a queue's `answer` is read from, for the tickets `keys` and those it recorded a choice for (a parent's sub-issues): the whole view is too large to keep. */
function slimmed(answer: Answer, keys: readonly string[]): Answer {
  const { entries, choices } = (answer[1] ?? {}) as { entries?: unknown; choices?: unknown };
  if (!Array.isArray(entries)) return answer;
  const wanted = new Set([...keys, ...(Array.isArray(choices) ? choices.map((each: { key?: string }) => String(each.key).toUpperCase()) : [])]);
  const named = entries.filter((each: { ticket?: { key?: string } }) => wanted.has(String(each.ticket?.key).toUpperCase()));
  return [answer[0], { entries: named, ...(choices === undefined ? {} : { choices }) }];
}

/** Whether `watch`'s try failed because of the tracker: its last call's failure, or what the route `thrown`, is one a later try can get past. */
const isTrackerFailure = (watch: Watch, thrown: unknown): boolean => (watch.last !== null && isTransient(watch.last.failure)) || (thrown !== null && isTransient(thrown));

class Writes implements Keeper {
  readonly #deps: Required<KeeperDeps>;
  readonly #entries = new Map<string, Entry>();
  /** The last write on each ticket, which the next one waits for. */
  readonly #lanes = new Map<string, Entry>();
  #unfinished: Entry[] = [];

  constructor(deps: KeeperDeps) {
    this.#deps = { now: Date.now, log: (line) => void process.stderr.write(`ticket:serve: ${line}\n`), waitsMs: TRY_WAITS_MS, giveUpMs: GIVE_UP_MS, heldMs: HELD_MS, searchPauseMs: SEARCH_PAUSE_MS, ...deps };
    for (const saved of loadWrites(this.#deps.path, this.#deps.log)) this.#restore(saved);
  }

  resume(): void {
    const waiting = this.#unfinished.sort((a, b) => (a.acceptedAt as number) - (b.acceptedAt as number));
    this.#unfinished = [];
    for (const entry of waiting) void this.#drive(entry, this.#waitBefore(entry, 0));
  }

  answer(path: string, body: Body, withinMs: number): Promise<Answer> | undefined {
    const write = writeOf(path, body);
    if (write === null) return undefined;
    this.#forgetOld();
    return this.#answerOf(this.#entryFor(path, body, write), Math.min(withinMs, MOST_WITHIN_MS));
  }

  /** The write the same call already made, else a new one for the POST to `path` with `body`, the write `write`, started. */
  #entryFor(path: string, body: Body, write: Write): Entry {
    const signature = signatureOf(path, body);
    const held = this.#entries.get(signature);
    if (held !== undefined) return held;
    const entry = new Entry({ signature, path, body, write, startedAt: this.#deps.now() });
    this.#entries.set(signature, entry);
    void this.#drive(entry, 0);
    return entry;
  }

  #restore(saved: SavedWrite): void {
    const write = writeOf(saved.path, saved.body) ?? { kept: true, label: saved.path, keys: [], searched: false };
    const entry = new Entry({ ...saved, write });
    entry.restore(saved.acceptedAt);
    this.#entries.set(entry.signature, entry);
    if (saved.finishedAt === undefined || saved.answer === undefined) this.#unfinished.push(entry);
    else entry.finish({ answer: saved.answer, thrown: null, transient: false }, saved.finishedAt);
  }

  /** How `entry` stands: at once when it has ended or been put off, else after at most `withinMs`. */
  async #answerOf(entry: Entry, withinMs: number): Promise<Answer> {
    if (entry.end === null) await entry.settledWithin(withinMs);
    if (entry.end !== null) return this.#endedAnswer(entry, entry.end);
    this.#accept(entry);
    return [202, { notYet: entry.notYet(this.#deps.now()) }];
  }

  /** The route's own answer in `end`, with when `entry` was accepted and ended when it was answered "not yet". */
  #endedAnswer(entry: Entry, end: Tried): Answer {
    if (entry.acceptedAt !== null) return [end.answer[0], { ...(end.answer[1] as object), accepted: { at: entry.acceptedAt, finishedAt: entry.finishedAt } }];
    if (end.thrown !== null) throw end.thrown.error;
    return end.answer;
  }

  /** Mark `entry` as answered "not yet", saving a kept one first. */
  #accept(entry: Entry): void {
    if (entry.acceptedAt !== null) return;
    entry.accept(this.#deps.now());
    if (entry.write.kept) this.#keep(entry);
  }

  /** Save `entry`, and take its acceptance back when that fails: the board cannot promise what a restart loses. */
  #keep(entry: Entry): void {
    try {
      this.#save();
    } catch (err) {
      this.#refuseToKeep(entry, err);
    }
  }

  #refuseToKeep(entry: Entry, err: unknown): never {
    entry.withdraw();
    throw new Error(`${entry.write.label} is under way, but the board could not keep it (${String((err as Error)?.message ?? err)}): read the ticket before you send it again`);
  }

  /** Run `entry` to its end, after `delayMs` and after the writes on its tickets that were asked for before it. */
  async #drive(entry: Entry, delayMs: number): Promise<void> {
    await this.#turn(entry);
    if (delayMs > 0) await pause(delayMs);
    for (let tries = 0; await this.#tryOnce(entry); tries += 1) await pause(this.#waitBefore(entry, tries));
  }

  /** Takes `entry`'s place on its tickets, and resolves when every write before it there has ended. */
  async #turn(entry: Entry): Promise<void> {
    const before = entry.write.keys.map((key) => this.#lanes.get(key)).filter((each): each is Entry => each !== undefined && each.end === null);
    for (const key of entry.write.keys) this.#lanes.set(key, entry);
    for (const earlier of before) await entry.waitFor(earlier);
  }

  /** Makes a try of `entry`, and ends it unless it is to be tried again, which is answered true. A write the board cannot keep is not tried again. */
  async #tryOnce(entry: Entry): Promise<boolean> {
    const end = await this.#try(entry);
    const again = end.transient && entry.write.kept && this.#putOff(entry);
    const overdue = again && this.#isOverdue(entry);
    if (!again || overdue) this.#finish(entry, overdue ? this.#givenUp(entry, end) : end);
    return again && !overdue;
  }

  /** Puts `entry` off to be tried again, and answers whether it is held for that. */
  #putOff(entry: Entry): boolean {
    this.#acceptOrSay(entry);
    entry.putOff();
    return entry.acceptedAt !== null;
  }

  #acceptOrSay(entry: Entry): void {
    try {
      this.#accept(entry);
    } catch (err) {
      this.#deps.log(String((err as Error).message));
    }
  }

  #isOverdue(entry: Entry): boolean {
    const { now, giveUpMs } = this.#deps;
    return entry.acceptedAt !== null && now() - entry.acceptedAt >= giveUpMs;
  }

  #waitBefore(entry: Entry, tries: number): number {
    const { waitsMs, searchPauseMs } = this.#deps;
    const wait = waitsMs[Math.min(tries, waitsMs.length - 1)];
    return entry.write.searched ? Math.max(wait, searchPauseMs) : wait;
  }

  async #try(entry: Entry): Promise<Tried> {
    const watch = entry.nextTry();
    try {
      return await this.#ran(entry, watch);
    } catch (error) {
      return { answer: [FAILED, { error: String((error as Error)?.message ?? error) }], thrown: { error }, transient: watch.undecided || isTrackerFailure(watch, error) };
    } finally {
      entry.count(watch);
    }
  }

  async #ran(entry: Entry, watch: Watch): Promise<Tried> {
    const answer = await watched(watch, () => this.#deps.run(entry.path, entry.body));
    return { answer, thrown: null, transient: watch.undecided || (answer[0] >= SERVICE_FAILED && isTrackerFailure(watch, null)) };
  }

  #givenUp(entry: Entry, end: Tried): Tried {
    const hours = Math.round(this.#deps.giveUpMs / MS_PER_HOUR);
    return { answer: [502, { error: `not done: ${entry.write.label} was tried for ${hours} h. The last cause: ${errorOf(end.answer)}` }], thrown: null, transient: false };
  }

  #finish(entry: Entry, end: Tried): void {
    entry.finish(entry.acceptedAt === null ? end : { ...end, answer: slimmed(end.answer, entry.write.keys) }, this.#deps.now());
    for (const key of entry.write.keys) if (this.#lanes.get(key) === entry) this.#lanes.delete(key);
    if (entry.acceptedAt === null) this.#entries.delete(entry.signature);
    else this.#record(entry, end);
  }

  /** Log how the accepted write `entry` ended, as `end` has it, and save it when it is kept. */
  #record(entry: Entry, end: Tried): void {
    this.#deps.log(`accepted write ${entry.write.label} ended: ${end.answer[0] < FAILED ? "done" : errorOf(end.answer)}`);
    if (entry.write.kept) this.#saveOrSay();
  }

  #saveOrSay(): void {
    try {
      this.#save();
    } catch (err) {
      this.#deps.log(`${this.#deps.path} could not be saved: ${String((err as Error)?.message ?? err)}`);
    }
  }

  #forgetOld(): void {
    const { now, heldMs } = this.#deps;
    for (const entry of [...this.#entries.values()]) {
      if (entry.finishedAt !== null && now() - entry.finishedAt >= heldMs) this.#entries.delete(entry.signature);
    }
  }

  #save(): void {
    const kept = [...this.#entries.values()].filter((entry) => entry.write.kept && entry.acceptedAt !== null);
    saveWrites(this.#deps.path, kept.map(({ signature, path, body, startedAt, acceptedAt, finishedAt, end }) => ({
      signature, path, body, startedAt, acceptedAt: acceptedAt as number, ...(end === null ? {} : { finishedAt: finishedAt as number, answer: end.answer }),
    })));
  }
}

/** The keeper over `deps`, holding the writes saved there. */
export const createKeeper = (deps: KeeperDeps): Keeper => {
  const writes = new Writes(deps);
  return { answer: (path, body, withinMs) => writes.answer(path, body, withinMs), resume: () => writes.resume() };
};
