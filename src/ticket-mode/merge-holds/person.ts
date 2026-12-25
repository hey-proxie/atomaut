/**
 * A person's holds, as the board records, shows and respects them (HEY-305). The feedback watch reads each finished run's open pull requests and every pull request already held for a person, records who holds which in `merge-holds.json`
 * (the sweep keeps the label from it), writes the line the run's card shows, and asks the arm bot for none that is held.
 * A hold `disarm` placed (`byHand`, HEY-368) is a person's hold too, which only `arm` ends, or the pull request merging or closing.
 *
 * @module
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import { personHoldLine, personHoldWords, type PersonHold } from "../../holds/person-hold.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { readEach } from "../pool-settle/pool-reads.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { askHoldLine } from "./ask.ts";
import { isForSomeone, reviewHoldLine, type Hold, type Holds } from "./decide.ts";
import { readPersonHold, type PersonHoldRead } from "./person-read.ts";
import { amendHolds, mergeHoldsPath, readHolds, recordedHolds } from "./store.ts";

/** A pull request to ask about, and the ticket it is for. */
type Watched = Readonly<{ url: string; key: string }>;

/** A watched pull request, and when it was read. */
type Seen = Watched & Readonly<{ now: number }>;

/** Read through `ctx` the person's hold on each open pull request of the `finished` runs, and on each already held for a person that `isAsked` names (all by default), and record what was read. A pull request that cannot be read keeps what was last known. */
export async function watchPersonHolds(ctx: PoolContext, finished: readonly Entry[], isAsked: (url: string) => boolean = () => true): Promise<void> {
  const held = recordedHolds(ctx.settings.stateDir);
  if (held === null) return;
  const watched = watchedPulls(finished, held, isAsked);
  if (watched.length === 0) return;
  const reads = await readEach(watched, ({ url }) => readPersonHold(ctx, url));
  const before = recordedHolds(ctx.settings.stateDir);
  if (before === null) return;
  const now = ctx.now();
  const after = watched.reduce((holds, pull, at) => noted(holds, { ...pull, now }, reads[at]), before);
  if (JSON.stringify(after) !== JSON.stringify(before)) amendHolds(ctx.settings.stateDir, () => after);
}

/** The line a run's card shows of the person's or review's hold on the pull request at `url`, by the record in `stateDir`, or null when there is none: who holds it, and that the code host would not. */
export function holdNoteOf(stateDir: string, url: string): string | null {
  const hold = recordedHolds(stateDir)?.[url];
  return hold === undefined ? null : noteOf(hold, lineOf(hold));
}

/** {@link holdNoteOf} of a review's hold alone (HEY-371) on the pull request at `url`, by the record in `stateDir`, whatever else holds it. */
export function reviewNoteOf(stateDir: string, url: string): string | null {
  const hold = recordedHolds(stateDir)?.[url];
  return hold?.review === undefined ? null : noteOf(hold, reviewHoldLine(hold.review));
}

/** `line` with `why` the code host refused the hold it is of, or null when there is no line. PURE. */
export function noteOf({ why }: Hold, line: string | null): string | null {
  if (line === null) return null;
  return why === undefined ? line : `${line}; could not be held from the queue (${why})`;
}

/** Why the arm bot is not to be asked about the pull request at `url`, by the record in `stateDir`, or null when nothing there says a person holds it. A record that cannot be read refuses. */
export function askRefusal(stateDir: string, url: string): string | null {
  const held = recordedHolds(stateDir);
  if (held === null) return "the record of held pull requests cannot be read";
  const hold = held[url];
  return hold === undefined ? null : wordsOf(hold);
}

/** The card's line for a hold of the ticket `key`, `byHand` before `person` before `review` before `ask`, or null when the hold is a round's alone. PURE. */
function lineOf({ byHand, person, review, ask, key }: Hold): string | null {
  if (byHand !== undefined) return `Held by ${byHand.who ?? "a person"} (taken out of the merge queue with disarm at ${byHand.at.slice(11, 16)} UTC): the board leaves it until it is armed again with arm`;
  if (person !== undefined) return personHoldLine(person);
  if (review !== undefined) return reviewHoldLine(review);
  return ask === undefined ? null : askHoldLine(key, ask);
}

/** A hold of the ticket `key` in words, `byHand` before `person` before `review` before `ask`, for a log line or a refusal, or null when the hold is a round's alone. PURE. */
export function wordsOf({ byHand, person, review, ask, key }: Hold): string | null {
  if (byHand !== undefined) return `held by ${byHand.who ?? "a person"} (taken out of the merge queue with disarm at ${byHand.at})`;
  if (person !== undefined) return personHoldWords(person);
  if (review !== undefined) return reviewHoldLine(review);
  return ask === undefined ? null : askHoldLine(key, ask);
}

/**
 * Why the board is not to push to the pull request at `url`, or null when nobody holds it: a commit of the board's own, once reviewed, would lift the person's hold. It is read through `ctx` here, as the watch does not read every pull request
 * the board updates. One whose hold cannot be read is not pushed to.
 */
export async function updateRefusal(ctx: PoolContext, url: string): Promise<string | null> {
  const byHand = handHoldWords(ctx.settings.stateDir, url);
  if (byHand !== null) return byHand;
  ctx.codeHost.refreshPull?.(url);
  const read = await readPersonHold(ctx, url);
  if (read === "unread") return "whether a person holds it could not be read";
  if (read === "untold" || read.hold === null) return null;
  return personHoldWords(read.hold);
}

/** The hold `disarm` placed on the pull request at `url` in words, by the record in `stateDir`, or null when there is none. A record that cannot be read is a hold not known: the words name the file and the error. */
export function handHoldWords(stateDir: string, url: string): string | null {
  try {
    const hold = readHolds(stateDir)[url];
    return hold?.byHand === undefined ? null : wordsOf(hold);
  } catch (err) {
    return `the record of held pull requests, ${mergeHoldsPath(stateDir)}, cannot be read (${messageOf(err)})`;
  }
}

/** Whether a person holds the pull request at `url`, by the record in `stateDir`. */
export const isPersonHeld = (stateDir: string, url: string): boolean => {
  const hold = recordedHolds(stateDir)?.[url];
  return hold !== undefined && isForSomeone(hold);
};

/** The open pull requests of the `finished` runs, and those `held` for a person that `isAsked` names, whose runs may be gone. */
function watchedPulls(finished: readonly Entry[], held: Holds, isAsked: (url: string) => boolean): Watched[] {
  const ofRuns = finished.flatMap((entry) => openPulls(entry).map(({ url }) => [url, entry.ticket.key] as const));
  const ofPeople = Object.entries(held).filter(([url, hold]) => isForSomeone(hold) && isAsked(url)).map(([url, { key }]) => [url, key] as const);
  return [...new Map([...ofPeople, ...ofRuns])].map(([url, key]) => ({ url, key }));
}

/** `holds` with what was `read` of the pull request `seen` noted on it: a person's hold recorded, or one that ended taken off. */
function noted(holds: Holds, seen: Seen, read: PersonHoldRead): Holds {
  if (read === "unread" || read === "untold") return holds;
  const current = read.state === "open" ? holds : handEnded(holds, seen.url);
  return read.hold === null ? unheld(current, seen.url) : heldBy(current, seen, read.hold);
}

/** `holds` without the hand hold on `url`, whose pull request merged or closed: the label and the record are the sweep's to clear. */
function handEnded(holds: Holds, url: string): Holds {
  const known = holds[url];
  return known?.byHand === undefined ? holds : { ...holds, [url]: withoutKeys(known, "byHand") };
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
