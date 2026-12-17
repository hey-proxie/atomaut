// @ts-check
/**
 * The routes of held filings (HEY-160): `GET /api/filings` lists them, grouped (`held.ts`), and `POST /api/filings/release`, `/dismiss` and `/merge` are a person's decisions about them. THE ROUTES FILE NOTHING. They write the person's marks
 * (`marks.ts`), and the filing pass (`sweep.ts`), which is the one filer, acts on them at its next tracker refresh: a route that filed by itself could file at the same moment as a running pass, and file the same finding twice.
 *
 * Every action takes an id, or a prefix of one that names exactly one held filing and is at least {@link PREFIX_CHARS} characters long: a held finding's id is `found:<run key>:` and 64 hex characters.
 */
import { groupHeld, groupOf, type HeldEntry, type HeldGroup, loadHeld } from "./held.ts";
import { type FilingMarks, isMarked, isTicketKey, loadMarks, saveMarks, withDismissed, withMerged, withReleased } from "./marks.ts";

/** The fewest characters of a prefix that names a held id. */
export const PREFIX_CHARS = 12;
/** The longest reason of a dismissal. */
export const REASON_CHARS = 500;
/** How many filings one merge takes. */
export const MERGE_MIN = 2;
export const MERGE_MAX = 20;

/** The states `GET /api/filings` lists. */
export const FILING_STATES = ["held", "released", "dismissed", "all"] as const;
export type FilingState = (typeof FILING_STATES)[number];

/** A group of filings as the routes answer it, with the state of its marks: held, released at a time, or dismissed at a time for a reason. */
export type FilingGroupView = HeldGroup & Readonly<{ state: "held" | "released" | "dismissed"; at?: number; reason?: string }>;

/** What `GET /api/filings` answers: the board's clock, the state asked, and the groups in it. */
export type FilingsView = Readonly<{ at: number; state: FilingState; groups: readonly FilingGroupView[] }>;

/** What an action answers: its sentence in the board's words, and the group it acted on. */
export type FilingActionView = Readonly<{ sentence: string; group: FilingGroupView }>;

/** What the routes need of the board: where its state is, and its clock. */
export type FilingsBoard = Readonly<{ stateDir: string; now: () => number }>;

/** A request to the routes: its method and path, its JSON and its query. */
export type FilingsRequest = Readonly<{ method: string; path: string; body?: unknown; query?: URLSearchParams }>;

type Answer = [number, unknown];
type Body = Readonly<Record<string, unknown>>;
const refuse = (status: number, error: string): Answer => [status, { error }];

/** The held filings of the last pass, the person's marks on them, and the filings that are held and not marked. */
type Read = Readonly<{ entries: readonly HeldEntry[]; marks: FilingMarks; held: readonly HeldEntry[] }>;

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
  return [200, { at: board.now(), state: state as FilingState, groups: groupsIn(readAll(board.stateDir), state as FilingState) } satisfies FilingsView];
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
    ...(asked("dismissed") ? dismissedGroups(read) : []),
  ];
}

/**
 * Each released id, with the filings merged into it, as a group.
 * @param read the held filings and the marks
 */
function releasedGroups(read: Read): FilingGroupView[] {
  const { entries, marks } = read;
  return Object.entries(marks.released).filter(([id]) => !(id in marks.dismissed) && !(id in marks.merged)).map(([id, at]) => {
    const merged = Object.entries(marks.merged).filter(([, into]) => into === id).map(([member]) => entryOf(entries, member));
    return { ...groupOf([entryOf(entries, id), ...merged]), id, state: "released", at };
  });
}

/**
 * The dismissed ids, the ones dismissed together as one group.
 * @param read the held filings and the marks
 */
function dismissedGroups(read: Read): FilingGroupView[] {
  const together = new Map<string, HeldEntry[]>();
  for (const [id, { at, reason }] of Object.entries(read.marks.dismissed)) together.set(`${at}\n${reason}`, [...(together.get(`${at}\n${reason}`) ?? []), entryOf(read.entries, id)]);
  return [...together.entries()].map(([key, members]) => {
    const [at, ...reason] = key.split("\n");
    return { ...groupOf(members), state: "dismissed", at: Number(at), reason: reason.join("\n") };
  });
}

/**
 * The entry of `id` in the last held filings, or one made of the id when the pass no longer holds it, for a mark whose filing was dropped.
 * @param entries the last held filings
 * @param id a marked id
 */
function entryOf(entries: readonly HeldEntry[], id: string): HeldEntry {
  return entries.find((entry) => entry.id === id) ?? { id, title: id, runKey: id.startsWith("found:") ? (id.split(":")[1] ?? null) : null, why: "cap", escalation: null, since: null };
}

/**
 * `POST /api/filings/release`: the filing's group is marked for filing, past the daily cap, at the pass's next run.
 * @param board the board's state and clock
 * @param body the request's JSON: `id`
 */
function release(board: FilingsBoard, body: Body): Answer {
  const { marks, held } = readAll(board.stateDir);
  const resolved = resolve(held, body.id);
  if ("refusal" in resolved) return resolved.refusal;
  const group = groupOfId(held, resolved.id);
  if (group.why === "moved") return refuse(409, movedRefusal(held.find(({ id }) => id === resolved.id) as HeldEntry));
  const others = group.members.map(({ id }) => id).filter((id) => id !== resolved.id);
  saveMarks(board.stateDir, withMerged(withReleased(marks, resolved.id, board.now()), others, resolved.id));
  const sentence = `released "${group.title}"${others.length === 0 ? "" : ` with ${others.length} more like it`}: it is filed at the board's next tracker refresh, past the daily cap`;
  return [200, { sentence, group: { ...group, id: resolved.id, state: "released", at: board.now() } } satisfies FilingActionView];
}

/**
 * `POST /api/filings/dismiss`: every filing of the filing's group is marked dropped, with the person's reason.
 * @param board the board's state and clock
 * @param body the request's JSON: `id` and `reason`
 */
function dismiss(board: FilingsBoard, body: Body): Answer {
  const { reason } = body;
  if (!isReason(reason)) return refuse(400, `reason must be one line of 1 to ${REASON_CHARS} characters`);
  const { marks, held } = readAll(board.stateDir);
  const resolved = resolve(held, body.id);
  if ("refusal" in resolved) return resolved.refusal;
  const group = groupOfId(held, resolved.id);
  const at = board.now();
  saveMarks(board.stateDir, withDismissed(marks, group.members.map(({ id }) => id), { at, reason: reason.trim() }));
  const sentence = `dismissed "${group.title}"${group.members.length === 1 ? "" : ` and ${group.members.length - 1} more like it`}: it is never filed, and is listed under dismissed`;
  return [200, { sentence, group: { ...group, state: "dismissed", at, reason: reason.trim() } } satisfies FilingActionView];
}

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
  saveMarks(board.stateDir, withMerged(marks, ids.filter((id) => id !== into), into));
  return [200, mergedView(held, ids, into)];
}

/**
 * What a merge answers: its sentence, and the group of the filings merged.
 * @param held the held filings that are not marked
 * @param ids the ids merged
 * @param into the id or the ticket's key they are merged into
 */
function mergedView(held: readonly HeldEntry[], ids: readonly string[], into: string): FilingActionView {
  const others = ids.filter((id) => id !== into).length;
  const where = isTicketKey(into) ? `${into}: each is recorded as filed there, and its run's ticket is related to it, at the board's next tracker refresh` : `${into}: it is filed at the board's next tracker refresh, with a line for each of the others`;
  const group = groupOf(ids.map((id) => held.find((entry) => entry.id === id) as HeldEntry));
  return { sentence: `merged ${others} filing${others === 1 ? "" : "s"} into ${where}`, group: { ...group, state: "held" } };
}

/**
 * The id or ticket key the merge is into, or the refusal.
 * @param held the held filings that are not marked
 * @param ids the ids merged
 * @param named what the caller named
 */
function intoOf(held: readonly HeldEntry[], ids: readonly string[], named: unknown): string | Answer {
  if (typeof named === "string" && isTicketKey(named)) return named;
  const resolved = resolve(held, named);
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
  const resolved = (ids as unknown[]).map((named) => resolve(held, named));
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

/** What resolves a named id: the held id it names, or the refusal. */
type Resolved = Readonly<{ id: string }> | Readonly<{ refusal: Answer }>;

/**
 * The held id that `named` names: the id itself, or the one held id it is a prefix of.
 * @param held the held filings that are not marked
 * @param named what the caller named
 */
function resolve(held: readonly HeldEntry[], named: unknown): Resolved {
  if (typeof named !== "string" || named === "") return { refusal: refuse(400, "id must be a held filing's id, or a prefix of one of at least 12 characters") };
  if (held.some(({ id }) => id === named)) return { id: named };
  const matches = named.length < PREFIX_CHARS ? [] : held.filter(({ id }) => id.startsWith(named));
  if (matches.length === 1) return { id: matches[0].id };
  if (matches.length > 1) return { refusal: refuse(409, `${named} is the start of ${matches.length} held filings: name more of the id`) };
  return { refusal: refuse(404, `${named} is not a held filing: filings lists the held ones`) };
}

/**
 * The sentence that refuses a filing sent to another board.
 * @param entry the moved filing
 */
const movedRefusal = (entry: HeldEntry): string => `${entry.id} was sent to the board that owns its repository: it is not filed on this board, so dismiss it once that board has it`;

/**
 * The group of `id` among `held`.
 * @param held the held filings that are not marked
 * @param id a held id
 */
const groupOfId = (held: readonly HeldEntry[], id: string): HeldGroup => groupHeld(held).find(({ members }) => members.some((member) => member.id === id)) as HeldGroup;

/**
 * The held filings of `stateDir`, and the marks on them, as one read.
 * @param stateDir the board's state directory
 */
function readAll(stateDir: string): Read {
  const entries = loadHeld(stateDir);
  const marks = loadMarks(stateDir);
  return { entries, marks, held: entries.filter(({ id }) => !isMarked(marks, id)) };
}
