/**
 * module: the queue in memory and its saving (HEY-274) -- a change is saved once, before the caller goes on, and one made of readings alone is joined with the next ones
 *
 * EVERY `set` WROTE THE WHOLE FILE, changed or not: 15.5 MB up to 3 times a second on the a11ign board, most of it the same content again. So a queue that says what the held one says is no change: nothing is written and nobody is told.
 *
 * WHAT A CALLER RELIES ON IS ON DISK WHEN `set` RETURNS: a queue, a phase, an outcome, a decision. Only a change made of readings alone (`readings.ts`) waits, up to JOIN_MS, and the next save carries it. The board saves what waits before it
 * answers a write (`flush`), and as the process exits (`flushAtExit`), so only a SIGKILL loses readings, and the board reads those again.
 */
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { keptLanded } from "../../lib/state-files/kept-writes.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isOnlyReadings } from "./readings.ts";
import { settleQueue } from "./settle.ts";
import type { Behind, CallOff, LineSink, QueueSaverDependencies, SavingStore, Task } from "./store.types.ts";

/** The longest a change of readings alone waits to be saved, and so the least time between two joined saves, in ms. */
export const JOIN_MS = 2_000;

/**
 * The store of the queue `first`, saved through `dependencies`.
 *
 * @param first the queue as it was loaded
 * @param dependencies how the queue is written, and who is told of a change
 */
export function createQueueStore(first: Queue, dependencies: QueueSaverDependencies): SavingStore {
  const saver = new QueueSaver(first, dependencies);
  return { get: () => saver.get(), set: (next) => saver.set(next), retry: () => saver.retry(), flush: () => saver.flush() };
}

class QueueSaver {
  #queue: Queue;
  #behind: Behind = "loaded";
  /** Calls the joined save that is due off; null when none is due. */
  #callOff: CallOff | null = null;
  readonly #deps: QueueSaverDependencies;

  constructor(first: Queue, dependencies: QueueSaverDependencies) {
    this.#queue = first;
    this.#deps = dependencies;
  }

  get(): Queue {
    return this.#queue;
  }

  /** Hold `next` and save it, now or joined. An owed change whose save failed is tried again even by a `next` that changes nothing: a caller that asks again must not be told it is saved when it is not. */
  set(next: Queue): void {
    const before = this.#queue;
    this.#queue = settleQueue(before, next);
    this.#behind = this.#behindSince(before);
    if (this.#behind === "readings") this.#saveLater();
    this.retry();
    if (this.#queue !== before) this.#deps.changed?.(this.#queue);
  }

  /** Save an owed change whose save failed; nothing when none is owed. */
  retry(): void {
    if (this.#behind === "owed") this.#save();
  }

  flush(): void {
    if (this.#behind === "owed" || this.#behind === "readings") this.#save();
  }

  /** Where the file stands now that the queue in memory, which was `before`, was set. */
  #behindSince(before: Queue): Behind {
    if (this.#behind === "loaded" || this.#behind === "owed") return "owed";
    if (this.#queue === before) return this.#behind;
    return isOnlyReadings(before, this.#queue) ? "readings" : "owed";
  }

  /** Write the queue now, with all that waited. A save that fails stays due, and is tried again after JOIN_MS. */
  #save(): void {
    this.#callOff?.();
    this.#callOff = null;
    const written = attempt(() => this.#deps.save(this.#queue));
    if (written.ok) {
      this.#behind = "saved";
      return;
    }
    this.#saveLater();
    throw written.error;
  }

  /** Save after JOIN_MS, unless a joined save is due already. */
  #saveLater(): void {
    const { later = timerOf } = this.#deps;
    this.#callOff ??= later(() => this.#saveJoined(), JOIN_MS);
  }

  #saveJoined(): void {
    const saved = attempt(() => this.#save());
    if (!saved.ok) this.#deps.err(`the queue could not be saved, and is tried again in ${JOIN_MS / 1000} s: ${messageOf(saved.error)}`);
  }
}

/** `run` once after `ms`, by a timer that keeps no process alive: what still waits at exit is `flushAtExit`'s. */
function timerOf(run: Task, ms: number): CallOff {
  const timer = setTimeout(run, ms).unref();
  return () => clearTimeout(timer);
}

/**
 * `answer`, a write's, given only once what it changed in `store` and in the state files is saved, a reading that could wait included, and refused when that cannot be saved. A write that was refused keeps its own reason.
 *
 * @param store the store to flush
 * @param answer the answer as the write's route works it out
 */
export async function onceSaved<T>(store: Pick<SavingStore, "flush">, answer: Promise<T>): Promise<T> {
  const routed = await attemptAsync(() => answer);
  // eslint-disable-next-line unicorn/no-declarations-before-early-exit -- the flush runs even when the write failed, so what waits is saved before the failure is thrown
  const saved = attempt(() => store.flush());
  const landed = await attemptAsync(keptLanded);
  if (!routed.ok) throw routed.error;
  if (!saved.ok) throw saved.error;
  if (!landed.ok) throw landed.error;
  return routed.value;
}

/**
 * Save what still waits in `store` as this process exits: an `exit` handler may do synchronous work alone, which the save is. A save that fails is said through `err`, and the process ends as it was ending.
 *
 * @param store the store to flush
 * @param error where a failed save is said
 */
export function flushAtExit(store: Pick<SavingStore, "flush">, error: LineSink): void {
  process.once("exit", () => {
    const saved = attempt(() => store.flush());
    if (!saved.ok) error(`the queue could not be saved as the instance stopped: ${messageOf(saved.error)}`);
  });
}
