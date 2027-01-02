/**
 * When a ticket ends (HEY-656): the first refresh that sees a finished ticket's pull requests merged saves its leftovers, its parent and the reasons it shares with its siblings, with when it ended, and saves them again when the ticket has merged another. A read that fails writes nothing and is tried again.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { recordedPullState, settledByPulls } from "../board-view/pull-requests/pull-settled.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { mergedSince } from "../queue/merge/queue-declaration-unread.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { readAllLeftovers, savedFile, savedPulls, saveLeftovers } from "./file.ts";
import { placesOf } from "./places.ts";
import { canAsk } from "./proposal.ts";
import { leftoversOf } from "./read.ts";
import { marked, sharedReasons } from "./reasons.ts";
import type { FindingsRead, Leftover, LeftoversFile, OwnLeftovers, Reading, Shared } from "./sibling-results.types.ts";

/** The most tickets read in one refresh: the first refresh after an update would otherwise read every finished ticket at once. */
export const READ_PER_PASS = 5;

/** The tickets whose last read failed, by board: they go behind the others. */
const failed = new WeakMap<PoolContext, Set<string>>();

/** The tickets found read, each with the pull requests it had merged, by board. */
const covered = new WeakMap<PoolContext, Set<string>>();

/**
 * Save the leftovers of each finished ticket that has a merged pull request they were not read from, at most {@link READ_PER_PASS} a refresh. A code host that reads no merged pull request gives none.
 * @param context the pool's context
 */
export async function syncSiblingResults(context: PoolContext): Promise<void> {
  const read = context.codeHost.readMergedFindings?.bind(context.codeHost);
  if (read === undefined) return;
  const behind = behindOf(context);
  const due = await dueEntries(context, behind);
  for (const entry of due) await saveOrKeepBehind(context, entry, { read, behind });
}

function behindOf(context: PoolContext): Set<string> {
  const behind = failed.get(context) ?? new Set<string>();
  failed.set(context, behind);
  return behind;
}

/** The finished tickets of `context` to read now: those in `behind`, whose last read failed, come last. */
async function dueEntries(context: PoolContext, behind: ReadonlySet<string>): Promise<Entry[]> {
  const ended = context.store.get().entries.filter(isEnded);
  const unread = await Promise.all(ended.map(async (entry) => (await isRead(context, entry) ? [] : [entry])));
  return unread.flat().toSorted((a, b) => Number(behind.has(a.ticket.key)) - Number(behind.has(b.ticket.key))).slice(0, READ_PER_PASS);
}

/** Whether, in the board of `context`, every merged pull request of `entry` is among those its saved leftovers were read from. What was found so is remembered, and the file is not read again until the ticket merges another. */
async function isRead(context: PoolContext, entry: Entry): Promise<boolean> {
  const known = covered.get(context) ?? new Set<string>();
  covered.set(context, known);
  const merged = mergedPulls(entry);
  const mark = [entry.ticket.key, ...merged].join(" ");
  if (known.has(mark)) return true;
  const saved = await savedPulls(context.settings.stateDir, entry.ticket.key);
  const isCovered = saved !== null && merged.every((url) => saved.includes(url));
  if (isCovered) known.add(mark);
  return isCovered;
}

const mergedPulls = (entry: Entry): string[] => pullsOf(entry).map(({ url }) => url).filter((url) => recordedPullState(entry, url) === "merged");

const isEnded = (entry: Entry): boolean => entry.phase === "finished" && entry.partial === undefined && settledByPulls(entry) === "completed";

async function saveOrKeepBehind(context: PoolContext, entry: Entry, { read, behind }: Reading): Promise<void> {
  const saved = await attemptAsync(() => saveEnded(context, entry, read));
  if (saved.ok) behind.delete(entry.ticket.key);
  else keepBehind(behind, entry.ticket.key, saved.error);
}

function keepBehind(behind: Set<string>, key: string, error: unknown): void {
  if (behind.has(key)) return;
  behind.add(key);
  log(`${key}: what it left could not be saved, and is tried again at the next refresh: ${messageOf(error)}`);
}

/** Read every merged pull request of `entry` with `read` and save in the board of `context` what they left. THROWS when one cannot be read. */
async function saveEnded(context: PoolContext, entry: Entry, read: FindingsRead): Promise<void> {
  const { ticket: { key, parent = null } } = entry;
  const pulls = mergedPulls(entry);
  const leftovers = await leftoversRead(pulls, read, key);
  const endedAt = mergedSince(context.store.get(), entry);
  const shared = await sharedWith(context.settings.stateDir, { key, parent, endedAt, leftovers });
  const earlier = earlierOf(await savedFile(context.settings.stateDir, key));
  await saveLeftovers(context.settings.stateDir, { v: 1, ticket: key, parent, at: context.now(), ...(endedAt !== undefined && { endedAt }), pulls, leftovers, shared, ...(earlier !== undefined && { earlier }) });
}

/** What the file saved before, `previous`, leaves to keep: what it held when it said no end. */
function earlierOf(previous: LeftoversFile | null): LeftoversFile["earlier"] {
  if (previous === null || previous.endedAt !== undefined) return previous?.earlier;
  return { at: previous.at, shared: previous.shared };
}

async function leftoversRead(pulls: readonly string[], read: FindingsRead, key: string): Promise<Leftover[]> {
  const leftovers: Leftover[] = [];
  for (const url of pulls) leftovers.push(...(await leftoversAt(url, read, key)));
  return leftovers;
}

async function leftoversAt(url: string, read: FindingsRead, key: string): Promise<Leftover[]> {
  const found = await read(url);
  if (found === null) throw new Error(`${url} could not be read`);
  if (found.unread !== undefined) log(`${key}: ${url} gave no text for ${found.unread.join(", ")}, so what is left there is not saved`);
  return leftoversOf(found).map((each) => marked(each, key));
}

/** The reasons the `leftovers` of the ticket `key`, which `endedAt` a time, share with those the siblings of its `parent` saved in `stateDirectory`. Only tickets that may raise a question are compared (HEY-720). */
async function sharedWith(stateDirectory: string, { key, parent, endedAt, leftovers }: OwnLeftovers): Promise<Shared[]> {
  if (!canAsk({ endedAt })) return [];
  const { files } = parent === null ? { files: [] } : await readAllLeftovers(stateDirectory);
  const siblings = files.filter((file) => file.parent === parent && file.ticket !== key && canAsk(file));
  return sharedReasons(placesOf([...siblings.flatMap((file) => file.leftovers), ...leftovers]));
}
