// @ts-check
/**
 * What the board knows of each repository's source of change hints (HEY-287): the receiver, the origin of each clone, and when each repository last delivered, which is kept beside the cursor.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { repositoryOfClone } from "../../project/declared-clone.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { eventSourceRow } from "./event-source.ts";
import type { EventSourceRow, EventSourceSetting, Listening, SourceFacts } from "./event-source.types.ts";
import type { Delivered, SourceBook, SourceBookDependencies, Memory } from "./source-book.types.ts";
import type { Identities, DeliveryNote } from "./source-book.types.ts";

/** What the last delivery of each repository is kept in, under the board's state directory. */
export const DELIVERED_ENTRY = "tickets/github-events.delivered.json";

/** What stands for the owner of a clone whose origin names none: no GitHub owner holds a `*`. */
const ANY_OWNER = "*";

/**
 * A book over the clones and settings `deps` name.
 * @param dependencies the clones, their setting, the state directory, the origin reads, the log and the clock
 */
export function sourceBook(dependencies: SourceBookDependencies): SourceBook {
  const memory: Memory = { now: { receiver: null, origin: () => undefined, isLoaded: false, listening: null }, delivered: new Map() };
  const path = join(dependencies.stateDir, DELIVERED_ENTRY);
  return {
    rows: () => rowsOf(dependencies, memory),
    ...choicesOf(dependencies, memory),
    listeningFrom: (read) => { memory.now.listening = read; },
    receiverIs: (state) => { memory.now.receiver = state; },
    refresh: () => refresh(dependencies, memory, path),
    noteDeliveries: (deliveries) => noteDeliveries({ path, log: dependencies.log, memory }, deliveries),
  };
}

/**
 * What the book says of one repository's deliveries and listeners.
 * @param dependencies the clones, their setting and the clock
 * @param memory what the book remembers
 */
function choicesOf(dependencies: SourceBookDependencies, memory: Memory): Pick<SourceBook, "passesOver" | "listens"> {
  return {
    passesOver: (repository) => ["poll", "gh-listen"].includes(settingOf(dependencies, memory, repository.toLowerCase())),
    listens: (repository) => isListened(dependencies, memory, repository.toLowerCase()),
  };
}

/**
 * Every clone's row, or null while the receiver is not known. Deliveries name a repository, so the clones of one share what any name of it sets.
 * @param dependencies the clones, their setting and the clock
 * @param memory what the book remembers
 */
function rowsOf(dependencies: SourceBookDependencies, memory: Memory): readonly EventSourceRow[] | null {
  const { receiver } = memory.now;
  if (receiver === null) return null;
  const read = memory.now.listening;
  const listening = [...(read?.() ?? [])];
  return identitiesOf(dependencies, memory).map(({ name, identity }) => eventSourceRow({
    ...factsOf(dependencies, memory, identity), repository: name, receiver,
    listening: read === null ? undefined : combined(listening.filter(([repository]) => isRepository(identity, repository)).map(([, each]) => each)),
  }));
}

/**
 * What the choice for the repository `identity` stands for is made from, apart from the receiver.
 * @param dependencies the clones, their setting and the clock
 * @param memory what the book remembers
 * @param identity a clone's repository, or a lower-cased `owner/name`
 */
function factsOf(dependencies: SourceBookDependencies, memory: Memory, identity: string): Pick<SourceFacts, "setting" | "deliveredAt" | "now"> {
  const { now = Date.now } = dependencies;
  return { setting: settingOf(dependencies, memory, identity), deliveredAt: lastDeliveryOf(memory, identity), now: now() };
}

/**
 * The listening of the repositories one clone stands for, as one.
 * @param all each repository's
 */
function combined(all: readonly Listening[]): Listening {
  let sum: Listening = { open: 0, attached: 0, failure: null };
  for (const each of all) sum = { open: sum.open + each.open, attached: sum.attached + each.attached, failure: sum.failure ?? each.failure };
  return sum;
}

/**
 * Whether the pull requests of the lower-cased `repository` are to be listened to.
 * @param dependencies the clones, their setting and the clock
 * @param memory what the book remembers
 * @param repository a lower-cased `owner/name`
 */
function isListened(dependencies: SourceBookDependencies, memory: Memory, repository: string): boolean {
  const { receiver } = memory.now;
  if (receiver === null) return false;
  const facts = factsOf(dependencies, memory, repository);
  if (facts.setting === "gh-listen") return true;
  return facts.setting === "auto" && eventSourceRow({ ...facts, repository, receiver }).source !== "webhook";
}

/**
 * The setting of a repository: `poll` when any name of it in `clones` says so, else what another name of it forces, else `auto`.
 * @param dependencies the clones and their setting
 * @param memory the origin reader
 * @param repository a clone's repository, or a lower-cased `owner/name`
 */
function settingOf(dependencies: SourceBookDependencies, memory: Memory, repository: string): EventSourceSetting {
  const said = identitiesOf(dependencies, memory)
    .filter(({ identity }) => isRepository(identity, repository) || identity === repository)
    .flatMap(({ name }) => dependencies.settings[name] ?? []);
  return said.includes("poll") ? "poll" : (said.find((setting) => setting !== "auto") ?? "auto");
}

/**
 * Each clone's name with the repository it is taken for, lower-cased: the declared one, else the one its origin names, else any owner's repository of its name, as the board takes a clone that says neither.
 * @param dependencies the host's clones and the declared repositories
 * @param dependencies.clones the host's clones
 * @param dependencies.declared the declared repositories
 * @param memory the origin reader
 */
function identitiesOf({ clones, declared = () => [] }: SourceBookDependencies, memory: Memory): Identities {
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
 * @param dependencies the clones and the origin reads
 * @param dependencies.clones the host's clones
 * @param dependencies.origins how their origins are read
 * @param memory what the book remembers
 * @param path the kept file
 */
async function refresh({ clones, origins }: SourceBookDependencies, memory: Memory, path: string): Promise<void> {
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
  const delivered = await readDelivered(path);
  for (const [repository, at] of delivered) memory.delivered.set(repository, at);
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
async function noteDeliveries({ path, log, memory }: DeliveryNote, deliveries: readonly Delivered[]): Promise<void> {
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
function remember(delivered: Map<string, number>, { repo: repository, receivedAt }: Delivered): boolean {
  const at = Date.parse(receivedAt);
  if (typeof repository !== "string" || Number.isNaN(at) || at <= (delivered.get(repository.toLowerCase()) ?? 0)) return false;
  delivered.set(repository.toLowerCase(), at);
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
