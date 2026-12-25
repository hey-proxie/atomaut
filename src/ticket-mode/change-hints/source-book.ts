// @ts-check
/**
 * What the board knows of each repository's source of change hints (HEY-287): the receiver, the origin of each clone, and when each repository last delivered, which is kept beside the cursor.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { repositoryOfClone } from "../../project/declared-clone.ts";
import type { DeclaredRepository } from "../../project/declared-clone.types.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.ts";
import { eventSourceRow, type EventSourceRow, type EventSourceSetting, type Listening, type ReceiverState, type SourceFacts } from "./event-source.ts";

/** What the last delivery of each repository is kept in, under the board's state directory. */
export const DELIVERED_ENTRY = "tickets/github-events.delivered.json";

/** What stands for the owner of a clone whose origin names none: no GitHub owner holds a `*`. */
const ANY_OWNER = "*";

/** A stored delivery, as far as the book reads it. */
type Delivered = Readonly<{ repo: string | null; receivedAt: string }>;

export type SourceBook = Readonly<{
  /** Every repository's row, or null before the receiver has been looked for. */
  rows(): readonly EventSourceRow[] | null;
  /** Whether the deliveries of `repository` (`owner/name`) are passed over, because it is set to `poll` or to `gh-listen`. */
  passesOver(repository: string): boolean;
  /** Whether the pull requests of `repository` are to be listened to: it is set to `gh-listen`, or to `auto` and no webhook serves it. Not before the receiver has been looked for. */
  listens(repository: string): boolean;
  /** Where the rows get how listening stands for each repository, lower-cased: `read` answers it. */
  listeningFrom(read: () => ReadonlyMap<string, Listening>): void;
  receiverIs(state: ReceiverState): void;
  /** Reads the clones' origins, and on the first call the kept deliveries. */
  refresh(): Promise<void>;
  noteDeliveries(deliveries: readonly Delivered[]): Promise<void>;
}>;

export type SourceBookDeps = Readonly<{
  /** The host's clones, read at each use: the board adds one it clones on demand. */
  clones: Readonly<Record<string, string>>;
  settings: Readonly<Record<string, EventSourceSetting>>;
  stateDir: string;
  /** Reads the origins of `clones`, as `warmOrigins` does. */
  origins: (clones: Readonly<Record<string, string>>) => Promise<OriginReader>;
  log: (line: string) => void;
  now?: () => number;
  /** The project's declared code repositories, which say whose checkout a clone under a declared key is. None when absent. */
  declared?: () => readonly DeclaredRepository[];
}>;

/** What one book remembers: what the receiver is, the origin reader, and the last delivery of each repository by its lower-cased `owner/name`, once the kept ones are loaded. */
type Memory = Readonly<{ now: { receiver: ReceiverState | null; origin: OriginReader; isLoaded: boolean; listening: (() => ReadonlyMap<string, Listening>) | null }; delivered: Map<string, number> }>;

/**
 * A book over the clones and settings `deps` name.
 * @param deps the clones, their setting, the state directory, the origin reads, the log and the clock
 */
export function sourceBook(deps: SourceBookDeps): SourceBook {
  const memory: Memory = { now: { receiver: null, origin: () => undefined, isLoaded: false, listening: null }, delivered: new Map() };
  const path = join(deps.stateDir, DELIVERED_ENTRY);
  return {
    rows: () => rowsOf(deps, memory),
    ...choicesOf(deps, memory),
    listeningFrom: (read) => { memory.now.listening = read; },
    receiverIs: (state) => { memory.now.receiver = state; },
    refresh: () => refresh(deps, memory, path),
    noteDeliveries: (deliveries) => noteDeliveries({ path, log: deps.log, memory }, deliveries),
  };
}

/**
 * What the book says of one repository's deliveries and listeners.
 * @param deps the clones, their setting and the clock
 * @param memory what the book remembers
 */
function choicesOf(deps: SourceBookDeps, memory: Memory): Pick<SourceBook, "passesOver" | "listens"> {
  return {
    passesOver: (repository) => ["poll", "gh-listen"].includes(settingOf(deps, memory, repository.toLowerCase())),
    listens: (repository) => isListened(deps, memory, repository.toLowerCase()),
  };
}

/**
 * Every clone's row, or null while the receiver is not known. Deliveries name a repository, so the clones of one share what any name of it sets.
 * @param deps the clones, their setting and the clock
 * @param memory what the book remembers
 */
function rowsOf(deps: SourceBookDeps, memory: Memory): readonly EventSourceRow[] | null {
  const { receiver } = memory.now;
  if (receiver === null) return null;
  const read = memory.now.listening;
  const listening = [...(read?.() ?? [])];
  return identitiesOf(deps, memory).map(({ name, identity }) => eventSourceRow({
    ...factsOf(deps, memory, identity), repository: name, receiver,
    listening: read === null ? undefined : combined(listening.filter(([repository]) => isRepository(identity, repository)).map(([, each]) => each)),
  }));
}

/**
 * What the choice for the repository `identity` stands for is made from, apart from the receiver.
 * @param deps the clones, their setting and the clock
 * @param memory what the book remembers
 * @param identity a clone's repository, or a lower-cased `owner/name`
 */
function factsOf(deps: SourceBookDeps, memory: Memory, identity: string): Pick<SourceFacts, "setting" | "deliveredAt" | "now"> {
  const { now = Date.now } = deps;
  return { setting: settingOf(deps, memory, identity), deliveredAt: lastDeliveryOf(memory, identity), now: now() };
}

/**
 * The listening of the repositories one clone stands for, as one.
 * @param all each repository's
 */
function combined(all: readonly Listening[]): Listening {
  return all.reduce((sum, each) => ({ open: sum.open + each.open, attached: sum.attached + each.attached, failure: sum.failure ?? each.failure }), { open: 0, attached: 0, failure: null });
}

/**
 * Whether the pull requests of the lower-cased `repository` are to be listened to.
 * @param deps the clones, their setting and the clock
 * @param memory what the book remembers
 * @param repository a lower-cased `owner/name`
 */
function isListened(deps: SourceBookDeps, memory: Memory, repository: string): boolean {
  const { receiver } = memory.now;
  if (receiver === null) return false;
  const facts = factsOf(deps, memory, repository);
  if (facts.setting === "gh-listen") return true;
  return facts.setting === "auto" && eventSourceRow({ ...facts, repository, receiver }).source !== "webhook";
}

/**
 * The setting of a repository: `poll` when any name of it in `clones` says so, else what another name of it forces, else `auto`.
 * @param deps the clones and their setting
 * @param memory the origin reader
 * @param repository a clone's repository, or a lower-cased `owner/name`
 */
function settingOf(deps: SourceBookDeps, memory: Memory, repository: string): EventSourceSetting {
  const said = identitiesOf(deps, memory)
    .filter(({ identity }) => isRepository(identity, repository) || identity === repository)
    .flatMap(({ name }) => deps.settings[name] ?? []);
  return said.includes("poll") ? "poll" : (said.find((setting) => setting !== "auto") ?? "auto");
}

/**
 * Each clone's name with the repository it is taken for, lower-cased: the declared one, else the one its origin names, else any owner's repository of its name, as the board takes a clone that says neither.
 * @param deps the host's clones and the declared repositories
 * @param deps.clones the host's clones
 * @param deps.declared the declared repositories
 * @param memory the origin reader
 */
function identitiesOf({ clones, declared = () => [] }: SourceBookDeps, memory: Memory): Readonly<{ name: string; identity: string }>[] {
  const code = declared();
  return Object.entries(clones).map(([name, path]) => ({ name, identity: (repositoryOfClone(name, path, { code, remote: memory.now.origin }) ?? `${ANY_OWNER}/${name}`).toLowerCase() }));
}

/**
 * When the repository `identity` stands for last delivered, or undefined for never.
 * @param memory the deliveries
 * @param identity a clone's repository
 */
function lastDeliveryOf(memory: Memory, identity: string): number | undefined {
  const times = [...memory.delivered].filter(([repository]) => isRepository(identity, repository)).map(([, at]) => at);
  return times.length === 0 ? undefined : Math.max(...times);
}

/**
 * Whether the lower-cased `repository` is the one `identity` stands for.
 * @param identity a clone's repository
 * @param repository a delivery's
 */
function isRepository(identity: string, repository: string): boolean {
  return identity.startsWith(`${ANY_OWNER}/`) ? repository.endsWith(identity.slice(ANY_OWNER.length)) : repository === identity;
}

/**
 * Reads the clones' origins, and on the first call the kept deliveries.
 * @param deps the clones and the origin reads
 * @param deps.clones the host's clones
 * @param deps.origins how their origins are read
 * @param memory what the book remembers
 * @param path the kept file
 */
async function refresh({ clones, origins }: SourceBookDeps, memory: Memory, path: string): Promise<void> {
  await load(memory, path);
  const held = memory.now;
  held.origin = await origins(clones);
}

/**
 * Adds the deliveries kept at `path` to what is remembered, once.
 * @param memory what the book remembers
 * @param path the kept file
 */
async function load(memory: Memory, path: string): Promise<void> {
  const held = memory.now;
  if (held.isLoaded) return;
  for (const [repo, at] of await readDelivered(path)) memory.delivered.set(repo, at);
  held.isLoaded = true;
}

/**
 * Keeps when each repository of `deliveries` last delivered. A file that cannot be written is said and passed over, so it holds back no hint.
 * @param book where it is kept, the log and the memory
 * @param book.path the kept file
 * @param book.log the log
 * @param book.memory what the book remembers
 * @param deliveries the deliveries just read
 */
async function noteDeliveries({ path, log, memory }: Readonly<{ path: string; log: (line: string) => void; memory: Memory }>, deliveries: readonly Delivered[]): Promise<void> {
  await load(memory, path);
  const newer = deliveries.filter((delivery) => remember(memory.delivered, delivery));
  if (newer.length === 0) return;
  const written = await attemptAsync(() => writeDelivered(path, memory.delivered));
  if (!written.ok) log(`change hints: when each repository last delivered could not be kept: ${messageOf(written.error)}`);
}

/**
 * Remembers the `delivery` when it is its repository's newest, and says whether it was.
 * @param delivered when each repository last delivered
 * @param delivery a delivery just read
 * @param delivery.repo its repository
 * @param delivery.receivedAt when it was stored
 */
function remember(delivered: Map<string, number>, { repo, receivedAt }: Delivered): boolean {
  const at = Date.parse(receivedAt);
  if (typeof repo !== "string" || Number.isNaN(at) || at <= (delivered.get(repo.toLowerCase()) ?? 0)) return false;
  delivered.set(repo.toLowerCase(), at);
  return true;
}

/**
 * The last deliveries kept at `path`, or none for a file that is absent or holds no object.
 * @param path the kept file
 */
async function readDelivered(path: string): Promise<Map<string, number>> {
  const read = await attemptAsync(async () => Object.entries(JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>));
  return new Map(read.ok ? read.value.filter((entry): entry is [string, number] => typeof entry[1] === "number") : []);
}

/**
 * Keeps the last deliveries at `path`, written whole.
 * @param path the kept file
 * @param delivered when each repository last delivered
 */
async function writeDelivered(path: string, delivered: ReadonlyMap<string, number>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, `${JSON.stringify(Object.fromEntries(delivered))}\n`);
  await rename(`${path}.tmp`, path);
}
