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

/** A place as the order file writes it, before it is checked. */
export type PlaceCandidate = Readonly<{ repo: string | null; after: unknown[]; wait?: unknown }>;

/** A checked order, for the `parseOrder` answer. */
export type OrderFound = Readonly<{ order: Order }>;

/** Why an order is refused, as a sentence. */
export type Refusal = Readonly<{ refusal: string }>;

/** The order a file gives, before it is checked. */
export type OrderOutcome = OrderFound | Refusal;

/** The value a file's text reads as JSON. */
export type JsonValueRead = Readonly<{ value: unknown }>;

/** What `addPlace` is given: the batch's order, a ticket's key and its entry, and the batch's keys. */
export type PlaceSlot = Readonly<{ order: Map<string, Place>; key: string; place: unknown; batch: ReadonlySet<string> }>;

/** The state of a search for a cycle in an order. */
export type CycleSearch = { order: Order; done: Set<string>; path: string[] };
