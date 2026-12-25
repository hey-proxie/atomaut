// @ts-check
/**
 * The routes of held filings (HEY-160): `GET /api/filings` lists them, grouped (`held.ts`), and `POST /api/filings/release`, `/dismiss` and `/merge` are a person's decisions about them. THE ROUTES FILE NOTHING. They write the person's marks
 * (`marks.ts`), and the filing pass (`sweep.ts`), which is the one filer, acts on them at its next tracker refresh: a route that filed by itself could file at the same moment as a running pass, and file the same finding twice.
 *
 * A dismissal also takes a detector item `needs_attention` lists that is not held yet (`listed-detectors.ts`, HEY-327). It is dismissed alone.
 *
 * A release and a dismissal take one `id` or several `ids` (HEY-265), all or nothing. A released filing that the ticket writer or the tracker has not taken yet is listed as held, and says what it waits for.
 *
 * Every action takes an id, or a prefix of one that names exactly one filing it can act on and is at least {@link PREFIX_CHARS} characters long: a held finding's id is `found:<run key>:` and 64 hex characters. A detector item's id ends in its
 * target, so a prefix that stops inside a number names none: `…/pull/5` is not `…/pull/50`.
 */
import { loadSignals } from "../board-signals/store.ts";
import { filingRoom, reserveOf } from "../tracker-upkeep/filing-room.ts";
import { loadUpkeep, type TrackerUpkeep } from "../tracker-upkeep/state.ts";
import { type Chain, chainsOf } from "./descent/chains.ts";
import { inDrainOrder } from "./drain-order.ts";
import { loadLedger } from "./ledger.ts";
import type { Dropped, FilingLedger } from "./ledger.types.ts";
import { listedDetectors, settledWords } from "./listed-detectors.ts";
import { groupHeld, groupOf, loadHeld } from "./held.ts";
import type { HeldEntry, HeldGroup } from "./held.types.ts";
import { declinedIn } from "./descent/declined.ts";
import { isMarked, isTicketKey, loadMarks, saveMarks, releasedIds, withDismissed, withMerged, withReleased } from "./marks.ts";
import type { FilingMarks } from "./marks.types.ts";

/** The fewest characters of a prefix that names a held id. */
export const PREFIX_CHARS = 12;
/** The longest reason of a dismissal. */
export const REASON_CHARS = 500;
/** The most filings one release or dismissal names. */
export const ACTION_MAX = 50;
/** How many filings one merge takes. */
export const MERGE_MIN = 2;
export const MERGE_MAX = 20;

/** The states `GET /api/filings` lists. */
export const FILING_STATES = ["held", "released", "dismissed", "all"] as const;
export type FilingState = (typeof FILING_STATES)[number];

/** A group of filings as the routes answer it, with the state of its marks: held, released at a time, or dismissed at a time for a reason. */
export type FilingGroupView = HeldGroup & Readonly<{ state: "held" | "released" | "dismissed"; at?: number; reason?: string }>;

/** What `GET /api/filings` answers: the board's clock, the state asked, the groups in it, and the chains of parked findings (HEY-324), absent when there is none. */
export type FilingsView = Readonly<{ at: number; state: FilingState; groups: readonly FilingGroupView[]; chains?: readonly Chain[] }>;

/** What an action answers: its sentence in the board's words, and the group it acted on. */
export type FilingActionView = Readonly<{ sentence: string; group: FilingGroupView; groups?: readonly FilingGroupView[] }>;

/** What the routes need of the board: where its state is, its clock, and the keys that are or have been on it. */
export type FilingsBoard = Readonly<{ stateDir: string; now: () => number; onBoard?: () => ReadonlySet<string> }>;

/** A request to the routes: its method and path, its JSON and its query. */
export type FilingsRequest = Readonly<{ method: string; path: string; body?: unknown; query?: URLSearchParams }>;

type Answer = [number, unknown];
type Body = Readonly<Record<string, unknown>>;
const refuse = (status: number, error: string): Answer => [status, { error }];

/** The held filings of the last pass, the person's marks on them, the filings that still wait (not marked, or released and not taken yet), and what the board dropped itself. */
type Read = Readonly<{ entries: readonly HeldEntry[]; marks: FilingMarks; held: readonly HeldEntry[]; dropped: Readonly<Record<string, Dropped>> }>;

/**
 * The filings routes of `board`, or undefined when `request` names another route. A file that cannot be read THROWS, which the board answers with a 500 and the sentence.
 * @param board the board's state and clock
 * @param request the request's method, path, JSON and query
 */
export function filingsRoute(board: FilingsBoard, request: FilingsRequest): Answer | undefined {
  const { method, path } = request;
  if (method === "GET" && path === "/api/filings") return list(board, request.query?.get("state") ?? "held");
  return method === "POST" ? act(board, path, (request.body ?? {}) as Body) : undefined;
}

/**
 * The action `path` names, done, or undefined when it names none.
 * @param board the board's state and clock
 * @param path the request's path
 * @param body the request's JSON
 */
function act(board: FilingsBoard, path: string, body: Body): Answer | undefined {
  if (path === "/api/filings/release") return release(board, body);
  if (path === "/api/filings/dismiss") return dismiss(board, body);
  return path === "/api/filings/merge" ? merge(board, body) : undefined;
}

/**
 * The filings in `state`, as groups.
 * @param board the board's state and clock
 * @param state the word the caller asked for
 */
function list(board: FilingsBoard, state: string): Answer {
  if (!(FILING_STATES as readonly string[]).includes(state)) return refuse(400, `state must be one of ${FILING_STATES.join(", ")}`);
  const chains = chainsOf(loadLedger(board.stateDir), board.onBoard?.() ?? new Set());
  return [200, { at: board.now(), state: state as FilingState, groups: groupsIn(readAll(board.stateDir), state as FilingState), ...(chains.length === 0 ? {} : { chains }) } satisfies FilingsView];
}

/**
 * The groups of `state`: the held ones, then the released, then the dismissed, each only when asked for.
 * @param read the held filings and the marks
 * @param state the state asked for
 */
function groupsIn(read: Read, state: FilingState): FilingGroupView[] {
  const asked = (each: FilingState): boolean => state === each || state === "all";
  return [
    ...(asked("held") ? groupHeld(read.held).map((group): FilingGroupView => ({ ...group, state: "held" })) : []),
    ...(asked("released") ? releasedGroups(read) : []),
    ...(asked("dismissed") ? [...dismissedGroups(read), ...droppedGroups(read)] : []),
  ];
}

/**
 * Each released id that is not still waiting, with the filings merged into it, as a group.
 * @param read the held filings and the marks
 */
function releasedGroups(read: Read): FilingGroupView[] {
  const { entries, marks, held } = read;
  const waiting = new Set(held.map(({ id }) => id));
  return Object.entries(marks.released).filter(([id]) => !(id in marks.dismissed) && !(id in marks.merged) && !waiting.has(id)).map(([id, at]) => {
    const merged = Object.entries(marks.merged).filter(([, into]) => into === id).map(([member]) => entryOf(entries, member));
    const { members, ...group } = groupOf([entryOf(entries, id), ...merged]);
    return { ...group, members: [...members].sort((a, b) => Number(b.id === id) - Number(a.id === id)), id, state: "released", at };
  });
}

/**
 * The dismissed ids, the ones dismissed together as one group.
 * @param read the held filings and the marks
 */
function dismissedGroups(read: Read): FilingGroupView[] {
  const together = new Map<string, HeldEntry[]>();
  for (const [id, { at, reason }] of Object.entries(read.marks.dismissed)) together.set(`${at}\n${reason}`, [...(together.get(`${at}\n${reason}`) ?? []), entryOf(read.entries, id)]);
  return [...together].map(([key, members]) => {
    const [at, ...reason] = key.split("\n");
    return { ...groupOf(members), state: "dismissed", at: Number(at), reason: reason.join("\n") };
  });
}

/**
 * The findings the board dropped because the step they ask for has happened, each with the reason (HEY-265). One a person has released is not dropped.
 * @param read what the board dropped
 */
const droppedGroups = (read: Read): FilingGroupView[] => Object.entries(read.dropped).filter(([id]) => !(id in read.marks.released)).map(([id, { at, reason, title, runKey }]) =>
  ({ ...groupOf([{ id, title, runKey, why: "cap", escalation: null, since: null }]), state: "dismissed", at, reason }));

/**
 * The entry of `id` in the last held filings, or one made of the id when the pass no longer holds it, for a mark whose filing was dropped.
 * @param entries the last held filings
 * @param id a marked id
 */
function entryOf(entries: readonly HeldEntry[], id: string): HeldEntry {
  return entries.find((entry) => entry.id === id) ?? { id, title: id, runKey: id.startsWith("found:") ? (id.split(":")[1] ?? null) : null, why: "cap", escalation: null, since: null };
}

/**
 * `POST /api/filings/release`: the group of each filing named is marked for filing, past the daily cap, at the pass's next run. One id that is refused refuses them all, and nothing is marked.
 * @param board the board's state and clock
 * @param body the request's JSON: `id`, or `ids`
 */
function release(board: FilingsBoard, body: Body): Answer {
  const { marks, held } = releasableIn(board.stateDir);
  const named = namedGroups(held, body, HELD_ONLY);
  if ("refusal" in named) return named.refusal;
  const moved = named.groups.find(({ group }) => group.why === "moved");
  if (moved !== undefined) return refuse(409, movedRefusal(held.find(({ id }) => id === moved.id) as HeldEntry));
  const at = board.now();
  const upkeep = loadUpkeep(board.stateDir);
  saveMarks(board.stateDir, named.groups.reduce((next, each) => withMerged(withReleased(next, each.id, at), othersOf(each), each.id), marks));
  const limitOf = limitHoldOf(board, upkeep);
  return answerFor(named.groups.map((each) => ({ sentence: releasedWords(each, limitOf(each.id)), group: { ...each.group, id: each.id, state: "released", at } })));
}

/**
 * What a release can name in `stateDir`, and the person's marks: the filings that wait, and those a decision dropped that are not released yet (HEY-324).
 * @param stateDir the board's state directory
 */
function releasableIn(stateDir: string): Readonly<{ marks: FilingMarks; held: readonly HeldEntry[] }> {
  const { marks, held, dropped } = readAll(stateDir);
  const unreleased = declinedIn(dropped).filter(([id]) => !(id in marks.released));
  return { marks, held: [...held, ...unreleased.map(([id, { title, runKey }]): HeldEntry => ({ id, title, runKey, why: "cap", escalation: null, since: null }))] };
}

/**
 * What a release says of one group. PURE.
 * @param named the group, and the id it was named by
 * @param held why the tracker's issue limit holds it, or null when there is room for it
 */
function releasedWords(named: NamedGroup, held: string | null): string {
  const others = othersOf(named).length;
  const released = `released "${named.group.title}"${others === 0 ? "" : ` with ${others} more like it`}`;
  if (held === null) return `${released}: it is filed at the board's next tracker refresh, past the daily cap`;
  return `${released}: it stays held by the tracker's issue limit (${held}). It is filed before unreleased findings once there is room, past the daily cap`;
}

/**
 * Whether the tracker's issue limit holds the released filing `id` back, by the marks as they are now (HEY-293): the released filings that still wait are ranked as the pass files them, and those past the room left under the limit
 * stay held. Answers, for an id, why it stays held, or null when there is room for it.
 * @param board the board's state and clock
 * @param upkeep the upkeep's record, read before the marks were saved so that one that cannot be read refuses the action whole
 */
function limitHoldOf(board: FilingsBoard, upkeep: TrackerUpkeep): (id: string) => string | null {
  const room = filingRoom(upkeep);
  if (room === null) return () => null;
  const past = new Set(releasedInOrder(board).slice(room).flat());
  return (id) => (past.has(id) ? limitWords(upkeep) : null);
}

/**
 * The ids of each group of filings that waits and that a person released, in the order the pass files them.
 * @param board the board's state and clock
 */
function releasedInOrder(board: FilingsBoard): string[][] {
  const { entries, marks } = readAll(board.stateDir);
  const released = releasedIds(marks);
  const groups = groupHeld(waitingAsOneClass(board.stateDir, entries, marks)).filter(({ members }) => members.some(({ id }) => released.has(id)));
  const drainable = groups.map(({ members, severity, since }) => ({ ids: members.map(({ id }) => id), released: true, severity, since: since ?? board.now() }));
  return inDrainOrder(drainable).map(({ ids }) => ids);
}

/**
 * The `entries` the pass would still file, grouped as it groups them: whatever held them, they are one class. What waits is what the last pass holds, since the held file also keeps marked filings that were filed or are gone.
 * @param stateDir the board's state directory
 * @param entries the held file's filings
 * @param marks the person's marks
 */
function waitingAsOneClass(stateDir: string, entries: readonly HeldEntry[], marks: FilingMarks): HeldEntry[] {
  const released = releasedIds(marks);
  const { filed } = loadLedger(stateDir);
  const holding = new Set(loadSignals(stateDir).flatMap(({ kind, target }) => (kind === "filing-held" ? [target] : [])));
  const isDecided = (id: string): boolean => id in marks.dismissed || id in marks.merged || id in filed;
  const isForPerson = ({ id, why }: HeldEntry): boolean => why === "moved" || (why === "escalation" && !released.has(id));
  return entries.filter((entry) => holding.has(entry.id) && !isDecided(entry.id) && !isForPerson(entry)).map((entry) => ({ ...entry, why: "cap", escalation: null }));
}

/**
 * The numbers of the tracker's limit, or that it refused a ticket. PURE.
 * @param upkeep the upkeep's record of a tracker whose limit holds filings
 */
function limitWords(upkeep: TrackerUpkeep): string {
  const { active, limit, refused } = upkeep;
  if (refused !== undefined || limit === null) return "the tracker refused a new ticket";
  return `${active} of ${limit}, the last ${reserveOf(limit)} kept for people`;
}

/**
 * `POST /api/filings/dismiss`: every filing of each named filing's group is marked dropped, with the person's one reason; a detector item not held yet is a group of its own. One id that is refused refuses them all, and nothing is marked.
 * @param board the board's state and clock
 * @param body the request's JSON: `id` or `ids`, and `reason`
 */
function dismiss(board: FilingsBoard, body: Body): Answer {
  if (!isReason(body.reason)) return refuse(400, `reason must be one line of 1 to ${REASON_CHARS} characters`);
  const { marks, held } = readAll(board.stateDir);
  const named = namedGroups(held, body, unheldIn(board, marks, held));
  if ("refusal" in named) return named.refusal;
  const dismissal = { at: board.now(), reason: body.reason.trim() };
  saveMarks(board.stateDir, withDismissed(marks, named.groups.flatMap(({ group }) => group.members.map(({ id }) => id)), dismissal));
  return answerFor(named.groups.map(({ group }) => ({ sentence: dismissedWords(group), group: { ...group, state: "dismissed", ...dismissal } })));
}

/**
 * What a dismissal can name beside the filings that wait: the listed detector items not among them, and why an id that names nothing is refused.
 * @param board the board's state and clock
 * @param marks what the person decided
 * @param held the filings that wait
 */
function unheldIn(board: FilingsBoard, marks: FilingMarks, held: readonly HeldEntry[]): Unheld {
  const settled = { marks, ledger: loadLedger(board.stateDir), now: board.now() };
  const waiting = new Set(held.map(({ id }) => id));
  return {
    items: listedDetectors(board.stateDir, settled).filter(({ id }) => !waiting.has(id)),
    unknown: (id) => `${id} ${settledWords(settled, id) ?? "is not a held filing or a listed detector item: filings and needs_attention list them"}`,
  };
}

/**
 * What a dismissal says of one group. PURE.
 * @param group what was dismissed together
 */
const dismissedWords = (group: HeldGroup): string => `dismissed "${group.title}"${group.members.length === 1 ? "" : ` and ${group.members.length - 1} more like it`}: it is never filed, and is listed under dismissed`;

/** A group that a caller named, and the held id it was named by. */
type NamedGroup = Readonly<{ id: string; group: HeldGroup }>;

/**
 * The ids of the filings of a named group, but the one it was named by. PURE.
 * @param named the group, and the id the caller gave
 */
const othersOf = (named: NamedGroup): string[] => named.group.members.map(({ id }) => id).filter((each) => each !== named.id);

/**
 * The answer to an action on each of `done`: a sentence for each, on a line of its own, and the groups. `group` is the first, as a caller that names one filing reads it. PURE.
 * @param done what was done to each group, at least one
 */
const answerFor = (done: readonly Readonly<{ sentence: string; group: FilingGroupView }>[]): Answer =>
  [200, { sentence: done.map(({ sentence }) => sentence).join("\n"), group: done[0].group, groups: done.map(({ group }) => group) } satisfies FilingActionView];

/** What an action can name that is not held, each a group of its own, and the sentence that refuses an id that names nothing. */
type Unheld = Readonly<{ items: readonly HeldEntry[]; unknown: (named: string) => string }>;

/** The actions on held filings alone. */
const HELD_ONLY: Unheld = { items: [], unknown: (named) => `${named} is not a held filing: filings lists the held ones` };

/**
 * The group of each filing `body` names, each group once, by the first of its ids named; or the refusal of the first id that names none.
 * @param held the filings that wait
 * @param body the request's JSON: `id`, or `ids`
 * @param unheld what else the action can name, which is never grouped: its titles would change which held filings are alike
 */
function namedGroups(held: readonly HeldEntry[], body: Body, unheld: Unheld): Readonly<{ groups: readonly NamedGroup[] }> | Readonly<{ refusal: Answer }> {
  const { id, ids } = body;
  if (id !== undefined && ids !== undefined) return { refusal: refuse(400, "name either id or ids, not both") };
  if (ids !== undefined && !isActionList(ids)) return { refusal: refuse(400, `ids must name 1 to ${ACTION_MAX} held filings`) };
  const resolved = (ids ?? [id]).map((named) => resolve([...held, ...unheld.items], named, unheld.unknown));
  const refused = resolved.find((each) => "refusal" in each);
  if (refused !== undefined && "refusal" in refused) return refused;
  const named = resolved.map((each) => (each as { id: string }).id).map((each) => ({ id: each, group: groupFor(held, unheld.items, each) }));
  return { groups: named.filter(({ group }, index) => named.findIndex((other) => other.group.id === group.id) === index) };
}

/**
 * Whether `ids` is a list of as many ids as one action takes. PURE.
 * @param ids what the caller named
 */
const isActionList = (ids: unknown): ids is readonly unknown[] => Array.isArray(ids) && ids.length > 0 && ids.length <= ACTION_MAX;

/**
 * Whether `reason` is one line of text, not empty, and no longer than a dismissal takes.
 * @param reason what the caller gave
 */
const isReason = (reason: unknown): reason is string => typeof reason === "string" && reason.trim() !== "" && reason.length <= REASON_CHARS && !/[\r\n]/.test(reason);

/**
 * `POST /api/filings/merge`: the filings of `ids` are marked as one, filed as `into`, which is one of them or a ticket's key.
 * @param board the board's state and clock
 * @param body the request's JSON: `ids` and `into`
 */
function merge(board: FilingsBoard, body: Body): Answer {
  const { marks, held } = readAll(board.stateDir);
  const ids = resolvedIds(held, body.ids);
  if (!isIds(ids)) return ids;
  const moved = held.find((entry) => ids.includes(entry.id) && entry.why === "moved");
  if (moved !== undefined) return refuse(409, movedRefusal(moved));
  const into = intoOf(held, ids, body.into);
  if (typeof into !== "string") return into;
  const upkeep = loadUpkeep(board.stateDir);
  saveMarks(board.stateDir, withMerged(marks, ids.filter((id) => id !== into), into));
  return [200, mergedView(held, { ids, into, limited: isTicketKey(into) ? null : limitHoldOf(board, upkeep)(into) })];
}

/**
 * What a merge answers: its sentence, and the group of the filings merged.
 * @param held the held filings that are not marked
 * @param merged the ids merged, the id or the ticket's key they are merged into, and why the tracker's limit holds that filing, or null
 */
function mergedView(held: readonly HeldEntry[], merged: Readonly<{ ids: readonly string[]; into: string; limited: string | null }>): FilingActionView {
  const { ids, into, limited } = merged;
  const others = ids.filter((id) => id !== into).length;
  const where = isTicketKey(into) ? `${into}: each is recorded as filed there, and its run's ticket is related to it, at the board's next tracker refresh` : `${into}: ${mergedIntoFilingWords(limited)}, with a line for each of the others`;
  const group = groupOf(ids.map((id) => held.find((entry) => entry.id === id) as HeldEntry));
  return { sentence: `merged ${others} filing${others === 1 ? "" : "s"} into ${where}`, group: { ...group, state: "held" } };
}

/**
 * When the filing others are merged into is filed. PURE.
 * @param limited why the tracker's limit holds it, or null when there is room for it
 */
const mergedIntoFilingWords = (limited: string | null): string => (limited === null ? "it is filed at the board's next tracker refresh" : `it stays held by the tracker's issue limit (${limited}), and is filed once there is room`);

/**
 * The id or ticket key the merge is into, or the refusal.
 * @param held the held filings that are not marked
 * @param ids the ids merged
 * @param named what the caller named
 */
function intoOf(held: readonly HeldEntry[], ids: readonly string[], named: unknown): string | Answer {
  if (typeof named === "string" && isTicketKey(named)) return named;
  const resolved = resolve(held, named, HELD_ONLY.unknown);
  if ("refusal" in resolved) return resolved.refusal;
  return ids.includes(resolved.id) ? resolved.id : refuse(400, "into must be one of ids, or a ticket's key such as HEY-160");
}

/**
 * The ids `ids` names, each resolved, without a repeat; or the refusal.
 * @param held the held filings that are not marked
 * @param ids what the caller named
 */
function resolvedIds(held: readonly HeldEntry[], ids: unknown): readonly string[] | Answer {
  if (!Array.isArray(ids) || ids.length < MERGE_MIN || ids.length > MERGE_MAX) return refuse(400, `ids must name ${MERGE_MIN} to ${MERGE_MAX} held filings`);
  const resolved = (ids as unknown[]).map((named) => resolve(held, named, HELD_ONLY.unknown));
  const refused = resolved.find((each) => "refusal" in each);
  if (refused !== undefined && "refusal" in refused) return refused.refusal;
  const found = [...new Set(resolved.map((each) => (each as { id: string }).id))];
  return found.length < MERGE_MIN ? refuse(400, `ids must name ${MERGE_MIN} to ${MERGE_MAX} different held filings`) : found;
}

/**
 * Whether `value` is a list of ids, and not a refusal.
 * @param value what {@link resolvedIds} answered
 */
const isIds = (value: readonly string[] | Answer): value is readonly string[] => typeof value[0] === "string";

/** What resolves a named id: the id it names, or the refusal. */
type Resolved = Readonly<{ id: string }> | Readonly<{ refusal: Answer }>;

/**
 * The id among `filings` that `named` names: the id itself, or the one id it is a prefix of.
 * @param filings the filings that the action can name
 * @param named what the caller named
 * @param unknown the sentence that refuses an id that names none
 */
function resolve(filings: readonly HeldEntry[], named: unknown, unknown: Unheld["unknown"]): Resolved {
  if (typeof named !== "string" || named === "") return { refusal: refuse(400, "id must be a held filing's id, or a prefix of one of at least 12 characters") };
  if (filings.some(({ id }) => id === named)) return { id: named };
  const matches = named.length < PREFIX_CHARS ? [] : filings.filter((entry) => entry.id.startsWith(named) && !stopsInNumber(entry, named));
  if (matches.length === 1) return { id: matches[0].id };
  if (matches.length > 1) return { refusal: refuse(409, `${named} is the start of ${matches.length} ${matches.every(({ runKey }) => runKey !== null) ? "held filings" : "filings"}: name more of the id`) };
  return { refusal: refuse(404, unknown(named)) };
}

/**
 * Whether `prefix` of a detector item's id ends part way through a number, and so is the whole of another target's (`…/pull/5` of `…/pull/50`). A finding's id ends in a hash, which may be cut anywhere. PURE.
 * @param entry a filing whose id starts with `prefix`
 * @param prefix what the caller named
 */
const stopsInNumber = (entry: HeldEntry, prefix: string): boolean => entry.runKey === null && /\d$/.test(prefix) && /^\d/.test(entry.id.slice(prefix.length));

/**
 * The sentence that refuses a filing about another board's repository.
 * @param entry the filing held as `moved`
 */
const movedRefusal = (entry: HeldEntry): string => `${entry.id} belongs to another board's repository and is not filed here, so dismiss it once that board has it`;

/**
 * The group of `id`: its own when it is not held, else its group among `held`.
 * @param held the held filings that are not marked
 * @param unheld what else the action can name
 * @param id an id of one of them
 */
function groupFor(held: readonly HeldEntry[], unheld: readonly HeldEntry[], id: string): HeldGroup {
  const alone = unheld.find((entry) => entry.id === id);
  return alone === undefined ? (groupHeld(held).find(({ members }) => members.some((member) => member.id === id)) as HeldGroup) : groupOf([alone]);
}

/**
 * The held filings of `stateDir`, and the marks on them, as one read.
 * @param stateDir the board's state directory
 */
function readAll(stateDir: string): Read {
  const entries = loadHeld(stateDir);
  const marks = loadMarks(stateDir);
  const ledger = loadLedger(stateDir);
  return { entries, marks, held: entries.filter((entry) => !isMarked(marks, entry.id) || isStillWaiting(entry, marks, ledger)), dropped: ledger.dropped ?? {} };
}

/**
 * Whether a filing a person released waits all the same: the ticket writer had no room for it, or the tracker is full or did not take it, and no ticket or writer run is recorded for it since (HEY-265). It is listed as waiting, and not as released.
 * @param entry the filing as the last pass held it
 * @param marks the person's marks
 * @param ledger the filing ledger
 */
function isStillWaiting(entry: HeldEntry, marks: FilingMarks, ledger: FilingLedger): boolean {
  const { id, why } = entry;
  const waits = why === "writer" || why === "retry" || why === "tracker-full";
  return waits && id in marks.released && !(id in marks.dismissed) && !(id in marks.merged) && !(id in ledger.filed);
}
