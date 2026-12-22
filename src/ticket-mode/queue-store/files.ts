/**
 * module: the board's files on disk (HEY-274, ADR 0024) -- the database that holds its state, the small `queue.json` beside it, and the one move from a `queue.json` that held everything
 *
 * WHICH OF THE TWO HOLDS. The database does, once there is one. `queue.json` is written after its commit, and names it. One that does not name it was written whole: by the release before the database, whose state is moved in once, or by the
 * export a person ran before going back to such a release (`export-command.ts`), which left its mark in the database: only then is a database older than the file, and set aside, never deleted. A stop anywhere in the move leaves either the old
 * `queue.json` alone, and the next start moves it again, or a whole database.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { emptyQueue, queueAsRead, type SavedQueue } from "../queue.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { newestOfEach, QueueDatabase } from "./database.ts";
import { DATABASE_FILE, namesDatabase, outsideText } from "./outside-file.ts";
import { changedFields } from "./settle.ts";

/** How the files are opened: where `queue.json` is, the workers a queue that names none has, and where a move is said. */
export type QueueFilesOptions = Readonly<{ path: string; max: number; log: (line: string) => void }>;

/** The queue as it was loaded, and how the next one is saved: `save` returns once it is committed, and THROWS when it could not be. */
export type QueueFiles = Readonly<{ queue: Queue; save: (queue: Queue) => void }>;

/**
 * Open the board's state for its one writer, moving a `queue.json` that holds it whole into the database first. A board that never ran has neither file, and gets them with its first save. THROWS when the state cannot be read or moved: a board
 * that started without it would take every run for gone.
 *
 * @param options where the files are, and where a move is said
 */
export function openQueueFiles(options: QueueFilesOptions): QueueFiles {
  const files = new Files(options);
  return { queue: files.load(), save: (queue) => files.save(queue) };
}

class Files {
  readonly #path: string;
  readonly #databasePath: string;
  readonly #max: number;
  readonly #log: (line: string) => void;
  #database: QueueDatabase | null = null;
  /** The queue the database holds, or null while it holds none. */
  #saved: Queue | null = null;
  /** What this board last read or wrote in `queue.json`, and which file that was. */
  #outside: Readonly<{ text: string; file: string | null }> | null = null;

  constructor({ path, max, log }: QueueFilesOptions) {
    this.#path = path;
    this.#databasePath = join(dirname(path), DATABASE_FILE);
    this.#max = max;
    this.#log = log;
  }

  load(): Queue {
    if (!existsSync(this.#path)) return this.#withoutQueueFile();
    const text = readFileSync(this.#path, "utf8");
    const parsed = JSON.parse(text) as SavedQueue;
    if (namesDatabase(parsed)) return this.#fromDatabase(text);
    const whole = this.#eachTicketOnce(queueAsRead(parsed, this.#max));
    return this.#isNewerThanDatabase() ? this.#moved(whole) : this.#besideWhole(whole);
  }

  save(queue: Queue): void {
    mkdirSync(dirname(this.#path), { recursive: true });
    if (this.#database === null) this.#database = this.#databaseOf(queue);
    else this.#database.write(this.#saved, queue);
    this.#saved = queue;
    this.#writeOutside(outsideText(queue));
  }

  /** Whether a whole `queue.json` is the state: there is no database, or the queue was exported from it for an older release. */
  #isNewerThanDatabase(): boolean {
    if (!existsSync(this.#databasePath)) return true;
    const database = QueueDatabase.open(this.#databasePath);
    const exported = database.wasExported();
    database.close();
    return exported;
  }

  /** No `queue.json`: a board that never ran, unless the database is there without it. */
  #withoutQueueFile(): Queue {
    return existsSync(this.#databasePath) ? this.#fromDatabase(null) : emptyQueue(this.#max);
  }

  /** The queue the database holds, with `queue.json`, which says `outside`, brought up to it: a stop between the two writes leaves it behind. */
  #fromDatabase(outside: string | null): Queue {
    if (!existsSync(this.#databasePath)) throw new Error(`${this.#path} says the board's state is in ${this.#databasePath}, which is not there: put that file back before the board starts`);
    this.#database = QueueDatabase.open(this.#databasePath);
    const queue = queueAsRead(this.#database.read(), this.#max);
    this.#saved = queue;
    this.#outside = outside === null ? null : { text: outside, file: fileAt(this.#path) };
    this.#writeOutside(outsideText(queue));
    return queue;
  }

  /** The database's queue, beside a `queue.json` that holds `whole` and does not name it: a move that stopped before its last step, when the two are equal, or an older release that ran without the export and never had the whole queue. What such a release saved is kept beside it. */
  #besideWhole(whole: Queue): Queue {
    const aside = `${this.#path}.older-release-${stamp()}`;
    copyFileSync(this.#path, aside);
    const queue = this.#fromDatabase(null);
    if (changedFields(queue, whole).length === 0) rmSync(aside);
    else this.#log(`${this.#path} was saved by an older release with no \`atomaut ticket:queue-export\` before it, so the state is read from ${this.#databasePath}; what that release saved is kept in ${aside}`);
    return queue;
  }

  /** `queue` with one run for each ticket ({@link newestOfEach}). What is left out is said, and the kept file has it. */
  #eachTicketOnce(queue: Queue): Queue {
    const entries = newestOfEach(queue.entries);
    if (entries !== queue.entries) this.#log(`${this.#path} holds ${queue.entries.length - entries.length} older runs of tickets it holds twice, which are not moved`);
    return { ...queue, entries };
  }

  /** `queue`, which `queue.json` holds whole, moved into a new database, read back and compared before the commit, with the old file kept. */
  #moved(queue: Queue): Queue {
    const kept = this.#keepOldFile();
    this.#setDatabaseAside();
    this.#database = this.#databaseOf(queue);
    this.#saved = queue;
    this.#writeOutside(outsideText(queue));
    this.#log(`moved the board's state from ${this.#path} into ${this.#databasePath}: ${countsOf(queue)}, read back and equal; the old file is kept as ${kept}`);
    return queue;
  }

  /** A new database that holds `queue`. THROWS, with none made, when what it holds does not read back as `queue`. */
  #databaseOf(queue: Queue): QueueDatabase {
    const once = { ...queue, entries: newestOfEach(queue.entries) };
    return QueueDatabase.make(this.#databasePath, queue, (saved) => refuseDifference(once, queueAsRead(saved, this.#max)));
  }

  /** Copy `queue.json` to a name of its own, unless the copy a stopped move made is there. @returns the copy's path */
  #keepOldFile(): string {
    const first = join(dirname(this.#path), "queue.v1.json");
    if (existsSync(first) && readFileSync(first).equals(readFileSync(this.#path))) return first;
    const kept = existsSync(first) ? join(dirname(this.#path), `queue.v1.${stamp()}.json`) : first;
    copyFileSync(this.#path, kept);
    return kept;
  }

  /** Rename a database that is older than `queue.json` out of the way. Closing it folds its log in, and a log that is left goes first: a new database must never find the log of another. */
  #setDatabaseAside(): void {
    if (!existsSync(this.#databasePath)) return;
    const aside = join(dirname(this.#path), `board.${stamp()}.db`);
    for (const suffix of ["-wal", "-shm", ""]) if (existsSync(`${this.#databasePath}${suffix}`)) renameSync(`${this.#databasePath}${suffix}`, `${aside}${suffix}`);
    this.#log(`${this.#path} was exported from ${this.#databasePath} and is newer, so that database is kept as ${aside}`);
  }

  /** Replace `queue.json` by `text`, written beside it and renamed over it, unless it is still the file that says that: an export made beside a running board is replaced by its next save. */
  #writeOutside(text: string): void {
    if (text === this.#outside?.text && fileAt(this.#path) === this.#outside.file) return;
    const next = `${this.#path}.next`;
    writeFileSync(next, text);
    renameSync(next, this.#path);
    this.#outside = { text, file: fileAt(this.#path) };
  }
}

/** THROWS when `saved`, read back from the database, does not hold what `queue` does, naming the fields that differ. */
function refuseDifference(queue: Queue, saved: Queue): void {
  const differ = changedFields(queue, saved);
  if (differ.length > 0) throw new Error(`the board's state was not moved into its database, because ${differ.join(", ")} did not read back as written; queue.json is unchanged`);
}

/** What `queue` holds, counted, for the line that says it was moved. PURE. */
const countsOf = (queue: Queue): string => `${queue.entries.length} runs, ${Object.keys(queue.runLog ?? {}).length} run logs and ${Object.keys(queue.ciSpend ?? {}).length} CI records`;

/** Which file is at `path`, told apart from one renamed over it, or null for none. */
function fileAt(path: string): string | null {
  const found = statSync(path, { throwIfNoEntry: false });
  return found === undefined ? null : `${found.ino} ${found.mtimeMs} ${found.size}`;
}

/** The time now as a part of a file's name. */
const stamp = (): string => new Date().toISOString().replaceAll(/[:.]/g, "-");
