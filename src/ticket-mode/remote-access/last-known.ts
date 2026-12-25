// @ts-check
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A good answer and when it was read, as an ISO time. The page keeps the time and draws none (the boards show no age). */
export type Remembered = Readonly<{ value: unknown; readAt: string }>;

export type LastKnown = Readonly<{
  /** Keep `answer.value` as the last good answer of `connection`, reached as `identity`, to `answer.path` (its `/api` path with any query). */
  remember: (connection: string, identity: string, answer: { path: string; value: unknown }) => void;
  /** The last good answer of `connection` reached as `identity` to `path`, or undefined when none was read. */
  recall: (connection: string, identity: string, path: string) => Remembered | undefined;
}>;

/** The most paths kept for one connection, oldest dropped first. */
export const MOST_PATHS = 16;
/** A saved answer that did not change is written again only when the file's copy is this old, so a poll every 5s does not rewrite the file every time. */
export const REWRITE_AFTER_MS = 60_000;
/** The fewest milliseconds between two writes of one connection's file: the queue is polled every 5s and changes with every run. A change inside the gap is written when it ends. */
export const WRITE_GAP_MS = 5_000;

const CONNECTION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Where the last known answers live under the host's state directory.
 * @param stateDir the host's state directory
 */
export function lastKnownDirectory(stateDir: string): string {
  return join(stateDir, "tickets", "last-known");
}

type Held = Remembered & Readonly<{ identity: string }>;
type Entries = Map<string, Held>;

export type LastKnownOptions = Readonly<{ now?: () => number; writeGapMs?: number }>;

/**
 * The last known answers kept in the directory `dir`, loaded from a connection's file on its first use. `now` and `writeGapMs` are for a test.
 * A remote that cannot be reached still has something to show: the page draws the Last known view of it, beside its cannot reach answer (`remote-proxy.ts`).
 * An answer belongs to the machine it was read from, not to the connection's name: `recall` gives none read from another ssh target, so a connection pointed at a different host does not show the old host's tickets as its own.
 * @param dir the directory the connections' files are in
 * @param options the clock and the write gap, which a test sets
 * @param options.now the clock, in milliseconds, that stamps each answer
 * @param options.writeGapMs the fewest milliseconds between two writes of one connection's file
 */
export function createLastKnown(dir: string, { now = Date.now, writeGapMs = WRITE_GAP_MS }: LastKnownOptions = {}): LastKnown {
  const connectionOf = connectionLookup(dir, { now, writeGapMs });
  return {
    remember(name, identity, { path, value }) {
      connectionOf(name).remember(path, { value, readAt: new Date(now()).toISOString(), identity });
    },
    recall(name, identity, path) {
      return answerRecalledFrom(connectionOf(name).held(path), identity);
    },
  };
}

function connectionLookup(dir: string, clock: Required<LastKnownOptions>): (name: string) => Connection {
  const connections = new Map<string, Connection>();
  return (name) => {
    let held = connections.get(name);
    if (held === undefined) {
      held = openConnection(dir, name, clock);
      connections.set(name, held);
    }
    return held;
  };
}

function openConnection(dir: string, name: string, clock: Required<LastKnownOptions>): Connection {
  if (!CONNECTION_NAME.test(name)) throw new Error(`${name} is not a connection name`);
  return new Connection(dir, join(dir, `${name}.json`), clock);
}

function answerRecalledFrom(held: Held | undefined, identity: string): Remembered | undefined {
  return held === undefined || held.identity !== identity ? undefined : { value: held.value, readAt: held.readAt };
}

/**
 * A connection's answers in memory, what its file holds, and when it was last written.
 * Each connection has one mode-600 file, so one remote's large tickets answer is never rewritten by another's, and it is written atomically as `browser-sessions.ts` writes its file.
 */
class Connection {
  readonly #dir: string;
  readonly #path: string;
  readonly #clock: Required<LastKnownOptions>;
  readonly #entries: Entries;
  #onDisk: Entries;
  #wroteAt = Number.NEGATIVE_INFINITY;
  #pending: ReturnType<typeof setTimeout> | undefined = undefined;

  /**
 * The connection whose file is `path` in `dir`, holding what that file holds.
 * @param dir the directory the file is in
 * @param path the connection's file
 * @param clock the clock and the gap between two writes
 */
  constructor(dir: string, path: string, clock: Required<LastKnownOptions>) {
    this.#dir = dir;
    this.#path = path;
    this.#clock = clock;
    this.#entries = readEntries(path);
    this.#onDisk = new Map(this.#entries);
  }

  /** The answer held for `path`, from whichever machine it was read. */
  held(path: string): Held | undefined {
    return this.#entries.get(path);
  }

  /** Keep `entry` as the answer to `path`, dropping the oldest past {@link MOST_PATHS}, and write the file when it no longer holds it. */
  remember(path: string, entry: Held): void {
    const entries = this.#entries;
    entries.delete(path);
    entries.set(path, entry);
    for (const oldest of [...entries.keys()].slice(0, Math.max(0, entries.size - MOST_PATHS))) entries.delete(oldest);
    if (this.#differsFromFile(path, entry)) this.#schedule();
  }

  #differsFromFile(path: string, entry: Held): boolean {
    const onDisk = this.#onDisk.get(path);
    if (onDisk === undefined || onDisk.identity !== entry.identity || JSON.stringify(onDisk.value) !== JSON.stringify(entry.value)) return true;
    return Date.parse(entry.readAt) - Date.parse(onDisk.readAt) >= REWRITE_AFTER_MS;
  }

  #schedule(): void {
    const wait = this.#wroteAt + this.#clock.writeGapMs - this.#clock.now();
    if (wait <= 0) return this.#write();
    if (this.#pending !== undefined) return;
    this.#pending = setTimeout(() => this.#write(), wait);
    this.#pending.unref();
  }

  /** A file that cannot be written leaves the answers in memory only: the page is answered, and the next good answer tries the file again. */
  #write(): void {
    this.#pending = undefined;
    this.#wroteAt = this.#clock.now();
    this.#onDisk = this.#saveFile();
  }

  #saveFile(): Entries {
    try {
      this.#writeFile();
      return new Map(this.#entries);
    } catch {
      return new Map();
    }
  }

  #writeFile(): void {
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    const next = `${this.#path}.${process.pid}.tmp`;
    writeFileSync(next, JSON.stringify(Object.fromEntries(this.#entries)), { mode: 0o600 });
    renameSync(next, this.#path);
  }
}

/**
 * The file is a cache of what the instance can answer again, so a file that cannot be read counts as empty and the next good answer overwrites it, where the browser sessions' file is refused.
 * @param path the connection's file
 */
function readEntries(path: string): Entries {
  try {
    return entriesOf(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return new Map();
  }
}

function entriesOf(saved: unknown): Entries {
  if (saved === null || typeof saved !== "object" || Array.isArray(saved)) return new Map();
  const entries = Object.entries(saved).filter((entry): entry is [string, Held] => {
    const held = entry[1] as Partial<Held> | null;
    return held !== null && typeof held === "object" && "value" in held && typeof held.identity === "string" && typeof held.readAt === "string" && Number.isFinite(Date.parse(held.readAt));
  });
  return new Map(entries);
}
