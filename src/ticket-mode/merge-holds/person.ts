/**
 * A person's holds, as the board records, shows and respects them (HEY-305). The feedback watch reads each finished run's open pull requests and every pull request already held for a person, records who holds which in `merge-holds.json`
 * (the sweep keeps the label from it), writes the line the run's card shows, and asks the arm bot for none that is held.
 *
 * @module
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import { personHoldLine, personHoldWords, type PersonHold } from "../../person-hold.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool-context.ts";
import { readEach } from "../pool-reads.ts";
import { log } from "../pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Holds } from "./decide.ts";
import { readPersonHold, type PersonHoldRead } from "./person-read.ts";
import { amendHolds, recordedHolds } from "./store.ts";

/** A pull request to ask about, and the ticket it is for. */
type Watched = Readonly<{ url: string; key: string }>;

/** A watched pull request, and when it was read. */
type Seen = Watched & Readonly<{ now: number }>;

/** Read through `ctx` the person's hold on each open pull request of the `finished` runs, and on each already held for a person that `isAsked` names (all by default), and record what was read. A pull request that cannot be read keeps what was last known. */
export async function watchPersonHolds(ctx: PoolContext, finished: readonly Entry[], isAsked: (url: string) => boolean = () => true): Promise<void> {
  const held = recordedHolds(ctx.settings.stateDir);
  if (held === null) return;
  const watched = watchedPulls(finished, held).filter(({ url }) => isAsked(url) || finished.some((entry) => openPulls(entry).some((pull) => pull.url === url)));
  if (watched.length === 0) return;
  const reads = await readEach(watched, ({ url }) => readPersonHold(ctx, url));
  const before = recordedHolds(ctx.settings.stateDir);
  if (before === null) return;
  const now = ctx.now();
  const after = watched.reduce((holds, pull, at) => noted(holds, { ...pull, now }, reads[at]), before);
  if (JSON.stringify(after) !== JSON.stringify(before)) amendHolds(ctx.settings.stateDir, () => after);
}

/** The line a run's card shows of the person's hold on the pull request at `url`, by the record in `stateDir`, or null when no person holds it: who does, and that the code host would not hold it. */
export function holdNoteOf(stateDir: string, url: string): string | null {
  const hold = recordedHolds(stateDir)?.[url];
  if (hold?.person === undefined) return null;
  const line = personHoldLine(hold.person);
  return hold.why === undefined ? line : `${line}; could not be held from the queue (${hold.why})`;
}

/** Why the arm bot is not to be asked about the pull request at `url`, by the record in `stateDir`, or null when nothing there says a person holds it. A record that cannot be read refuses. */
export function askRefusal(stateDir: string, url: string): string | null {
  const held = recordedHolds(stateDir);
  if (held === null) return "the record of held pull requests cannot be read";
  const person = held[url]?.person;
  return person === undefined ? null : personHoldWords(person);
}

/**
 * Why the board is not to push to the pull request at `url`, or null when nobody holds it: a commit of the board's own, once reviewed, would lift the person's hold. It is read through `ctx` here, as the watch does not read every pull request
 * the board updates. One whose hold cannot be read is not pushed to.
 */
export async function updateRefusal(ctx: PoolContext, url: string): Promise<string | null> {
  ctx.codeHost.refreshPull?.(url);
  const read = await readPersonHold(ctx, url);
  if (read === "unread") return "whether a person holds it could not be read";
  if (read === "untold" || read.hold === null) return null;
  return personHoldWords(read.hold);
}

/** Whether a person holds the pull request at `url`, by the record in `stateDir`. */
export const isPersonHeld = (stateDir: string, url: string): boolean => recordedHolds(stateDir)?.[url]?.person !== undefined;

/** The open pull requests of the `finished` runs, and those `held` for a person whose runs may be gone. */
function watchedPulls(finished: readonly Entry[], held: Holds): Watched[] {
  const ofRuns = finished.flatMap((entry) => openPulls(entry).map(({ url }) => [url, entry.ticket.key] as const));
  const ofPeople = Object.entries(held).filter(([, hold]) => hold.person !== undefined).map(([url, { key }]) => [url, key] as const);
  return [...new Map([...ofPeople, ...ofRuns])].map(([url, key]) => ({ url, key }));
}

/** `holds` with what was `read` of the pull request `seen` noted on it: a person's hold recorded, or one that ended taken off. */
function noted(holds: Holds, seen: Seen, read: PersonHoldRead): Holds {
  if (read === "unread" || read === "untold") return holds;
  return read.hold === null ? unheld(holds, seen.url) : heldBy(holds, seen, read.hold);
}

/** `holds` with the person's `hold` on the pull request at `url` of the ticket `key`, recorded from `now` when no hold was. */
function heldBy(holds: Holds, { url, key, now }: Seen, hold: PersonHold): Holds {
  const known = holds[url] ?? { key, since: now, refused: true, forPerson: true };
  if (known.person === undefined) log(`${key}: ${url} is ${personHoldWords(hold)}: the board leaves it`);
  return { ...holds, [url]: { ...known, person: hold } };
}

/** `holds` without the person's hold on `url`: the label is the sweep's to lift. */
function unheld(holds: Holds, url: string): Holds {
  const known = holds[url];
  if (known?.person === undefined) return holds;
  log(`${known.key}: no person holds ${url} any more`);
  return { ...holds, [url]: withoutKeys(known, "person") };
}
