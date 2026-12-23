import type { ViewConnection } from "./types.ts";

/** A kept answer, and when it was read (milliseconds since the epoch). */
export type Kept<T> = Readonly<{ data: T; readAt: number }>;

const PREFIX = "ticket-mode.read.";

/** Where the answer to `path` from `connection` is kept: one instance's answers are never another's. The connections list is read at the root, as a null connection. */
export const cacheKey = (connection: ViewConnection | null, path: string): string => `${PREFIX}${connection === null ? "" : `${connection.kind}:${connection.name}`} ${path}`;

const isKept = (value: unknown): value is Kept<unknown> => typeof value === "object" && value !== null && "data" in value && typeof (value as { readAt?: unknown }).readAt === "number";

/** Whether a read of this page load started with nothing kept. Module state is per page load, because every route is a page load. */
let missed = false;

/** Whether any read of this page load started with nothing kept for it: the page then drew something the tab had not held. */
export const missedAtStart = (): boolean => missed;

/** Forgets the misses, for a test that starts a page load of its own. */
export function forgetMisses(): void {
  missed = false;
}

/** The answer kept for `path` from `connection`, or null when there is none or it cannot be read. A null is noted as a miss (`missedAtStart`). Every route is a page load, so the page draws this answer at once and refreshes it in place rather than starting from a skeleton. */
export function readCached<T>(connection: ViewConnection | null, path: string): Kept<T> | null {
  const kept = keptOrNull<T>(connection, path);
  if (kept === null) missed = true;
  return kept;
}

function keptOrNull<T>(connection: ViewConnection | null, path: string): Kept<T> | null {
  try {
    return keptFrom<T>(tabStorage()?.getItem(cacheKey(connection, path)));
  } catch {
    return null;
  }
}

/** THROWS when `stored` is not JSON. */
function keptFrom<T>(stored: string | null | undefined): Kept<T> | null {
  if (stored === null || stored === undefined) return null;
  const kept: unknown = JSON.parse(stored);
  return isKept(kept) ? (kept as Kept<T>) : null;
}

/** The browser's `sessionStorage`, or null where it is refused (a private window, a blocked site). Where it is refused, nothing is kept and the page starts from its skeleton. */
export function tabStorage(): Storage | null {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
}

/** Keep `data` as the answer to `path` from `connection`, read now. When it does not fit, the older copy goes too, so the next page never draws an answer older than this one. It holds no secret: these are answers the page already held, which `ticket:ui` keeps on disk too (`last-known.ts`). */
export function writeCached<T>(connection: ViewConnection | null, path: string, data: T): void {
  const key = cacheKey(connection, path);
  try {
    tabStorage()?.setItem(key, JSON.stringify({ data, readAt: Date.now() }));
  } catch {
    dropOlderCopy(key);
  }
}

function dropOlderCopy(key: string): void {
  try {
    tabStorage()?.removeItem(key);
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Refused storage keeps nothing, and so has nothing older to draw.
  }
}

/** Drop every answer the tab kept, to make room for what a person typed (`use-drafts.ts`), which matters more. */
export function clearCached(): void {
  try {
    removeKeptAnswers(tabStorage());
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Refused storage keeps nothing to drop.
  }
}

function removeKeptAnswers(storage: Storage | null): void {
  if (storage === null) return;
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "");
  for (const key of keys.filter((name) => name.startsWith(PREFIX))) storage.removeItem(key);
}
