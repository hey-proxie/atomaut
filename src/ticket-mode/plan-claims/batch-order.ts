// @ts-check
/**
 * How a ticket waits on the tickets it is `after`: `stacked` starts it on a blocker's open pull request in its repository when it has one, and
 * `merged` holds it until each of them has merged, then starts it on the default branch.
 */
export type Wait = "stacked" | "merged";

/**
 * Where one ticket of a batch stands: the repository its work lands in, or null, the tickets of the batch it waits on, and how it waits on them.
 * A file that leaves `wait` out means `stacked`.
 */
export type Place = Readonly<{ repo: string | null; after: readonly string[]; wait: Wait }>;

/** A batch's order, by key. A ticket the file leaves out has no entry. */
export type Order = ReadonlyMap<string, Place>;

/**
 * The tickets of its batch a ticket waits on to merge, from its place: those of `after` when it says `merged`, none otherwise. PURE.
 * @param place the ticket's place in the order, when the order has one
 */
export const mergeWaits = (place: Place | undefined): readonly string[] => (place?.wait === "merged" ? place.after : []);

const PLACE_SHAPE = "{ \"repo\": \"<repository>\" or null, \"after\": [\"<key>\", ...], \"wait\": \"stacked\" or \"merged\" (optional) }";
const WAITS: readonly unknown[] = ["stacked", "merged"];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isPlace = (candidate: unknown): candidate is { repo: string | null; after: unknown[]; wait?: unknown } => isObject(candidate)
  && (candidate.repo === null || typeof candidate.repo === "string") && Array.isArray(candidate.after)
  && candidate.after.every((k) => typeof k === "string") && (candidate.wait === undefined || WAITS.includes(candidate.wait));

/**
 * The order in `text`, for a batch of `keys`, or why it is refused.
 * An unattended run wrote the order and the board writes it to the tracker, so it is checked whole before any of it is used. A file that fails any check is refused as a whole, and the board writes no relation from it.
 * @param text the order file's text
 * @param keys the keys of the batch's tickets
 */
export function parseOrder(text: string, keys: readonly string[]): { order: Order } | { refusal: string } {
  const parsed = jsonOrRefusal(text);
  if ("refusal" in parsed) return parsed;
  if (!isObject(parsed.value)) return { refusal: "it is not one object keyed by ticket" };
  const placed = placesOf(parsed.value, new Set(keys));
  if ("refusal" in placed) return placed;
  const cycle = cycleIn(placed.order);
  if (cycle !== null) return { refusal: `its order goes round in a cycle: ${cycle.join(" -> ")}` };
  return placed;
}

function jsonOrRefusal(text: string): { value: unknown } | { refusal: string } {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { refusal: "it is not JSON" };
  }
}

function placesOf(value: Record<string, unknown>, batch: ReadonlySet<string>): { order: Order } | { refusal: string } {
  const order = new Map<string, Place>();
  for (const [key, place] of Object.entries(value)) {
    const refusal = addPlace({ order, key, place, batch });
    if (refusal !== undefined) return { refusal };
  }
  return { order };
}

type PlaceSlot = Readonly<{ order: Map<string, Place>; key: string; place: unknown; batch: ReadonlySet<string> }>;

/**
 * Adds the place of the slot's `key` to its `order` when it is valid, or returns why it is refused.
 * @param slot the batch's order, the ticket's key and entry, and the batch's keys
 */
function addPlace(slot: PlaceSlot): string | undefined {
  if (!slot.batch.has(slot.key)) return `it names ${slot.key}, which is not in the batch`;
  if (!isPlace(slot.place)) return `its entry for ${slot.key} is not ${PLACE_SHAPE}`;
  const after = slot.place.after as string[];
  const outside = after.find((k) => !slot.batch.has(k));
  if (outside !== undefined) return `${slot.key} waits on ${outside}, which is not in the batch`;
  if (after.includes(slot.key)) return `${slot.key} waits on itself`;
  slot.order.set(slot.key, { repo: slot.place.repo, after: [...new Set(after)], wait: (slot.place.wait as Wait | undefined) ?? "stacked" });
  return undefined;
}

type CycleSearch = { order: Order; done: Set<string>; path: string[] };

/**
 * A cycle in `order`, as the keys around it with the first repeated at the end, or null when it has none.
 * @param order the batch's order
 */
function cycleIn(order: Order): string[] | null {
  const search: CycleSearch = { order, done: new Set<string>(), path: [] };
  for (const key of order.keys()) {
    const cycle = cycleFrom(search, key);
    if (cycle !== null) return cycle;
  }
  return null;
}

function cycleFrom(search: CycleSearch, key: string): string[] | null {
  if (search.path.includes(key)) return [...search.path.slice(search.path.indexOf(key)), key];
  if (search.done.has(key)) return null;
  search.path.push(key);
  const cycle = firstCycleAfter(search, key);
  if (cycle !== null) return cycle;
  search.path.pop();
  search.done.add(key);
  return null;
}

function firstCycleAfter(search: CycleSearch, key: string): string[] | null {
  for (const next of search.order.get(key)?.after ?? []) {
    const cycle = cycleFrom(search, next);
    if (cycle !== null) return cycle;
  }
  return null;
}

/**
 * Each ticket `order` places in a repository that is not one of `clones` (the host file's `clones` keys), with why it is refused, by key. PURE.
 * A repository is matched by the name the host file gives its clone, not by the folder the checkout sits in, since the two can differ and then no clone matches.
 * The rest of the order still stands, its blockers included, because the waits it names are between tickets and say nothing about repositories. Only the
 * named repository is refused, and the caller hands that ticket to a person with the reason, as it does a ticket whose plan it cannot use.
 * @param order the batch's order
 * @param clones the keys of the host file's clones
 */
export function unknownRepos(order: Order, clones: readonly string[]): ReadonlyMap<string, string> {
  const known = new Set(clones);
  const names = clones.map((name) => `\`${name}\``).join(", ");
  return new Map([...order].flatMap(([key, { repo }]) => (repo === null || known.has(repo) ? []
    : [[key, `the planner placed ${key} in the repository \`${repo}\`, which is not one of this machine's clones (${names}), so the board gave it none. ${PLAN_KEPT}`] as const])));
}

const PLAN_KEPT = "Its plan is attached: Retry works it with no planned repository, so it starts in its project's repository, or, where its project names none, the worker chooses one";

/**
 * Why the board gave a ticket no repository when the planner placed it in one of the organisation's that it could not clone. PURE.
 * @param key the ticket's key
 * @param fullName the repository's full name, `owner/name`
 * @param why what went wrong when the board tried to clone it
 */
export const cloneRefusal = (key: string, fullName: string, why: string): string =>
  `the planner placed ${key} in \`${fullName}\`, a repository of the organisation that this machine has not cloned, and the board could not clone it (${why}), so it gave it none. ${PLAN_KEPT}`;
