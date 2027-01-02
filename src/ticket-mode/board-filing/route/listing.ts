// @ts-check
/**
 * `GET /api/filings` (HEY-160): the held filings, the released and the dismissed, as groups.
 */
import { triageSeen } from "../../triage/board/seen/seen.ts";
import { chainsOf } from "../descent/chains.ts";
import { groupHeld, groupOf } from "../held/held.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { heldCounts } from "../into-ticket/counts.ts";
import { loadLedger } from "../ledger.ts";
import type { Answer, FilingGroupView, FilingsBoard, FilingsView, Read } from "../route.types.ts";
import { refuse } from "./answers.ts";
import { readAll } from "./held-read.ts";

/** The states `GET /api/filings` lists. */
export const FILING_STATES = ["held", "released", "dismissed", "all", "gathered"] as const;

export type FilingState = (typeof FILING_STATES)[number];

/**
 * {@link list}, with what is seen of triage (HEY-675) beside the counts.
 * @param board the board's state, clock and triage settings
 * @param state the word the caller asked for
 */
export async function listWithTriage(board: FilingsBoard, state: string): Promise<Answer> {
  const [status, body] = list(board, state);
  if (status !== 200) return [status, body];
  const triage = await triageSeen({ stateDir: board.stateDir, settings: board.triage, now: board.now() });
  return [status, { ...(body as FilingsView), triage } satisfies FilingsView];
}

/**
 * The filings in `state`, as groups.
 * @param board the board's state and clock
 * @param state the word the caller asked for
 */
export function list(board: FilingsBoard, state: string): Answer {
  if (!(FILING_STATES as readonly string[]).includes(state)) return refuse(400, `state must be one of ${FILING_STATES.join(", ")}`);
  const chains = chainsOf(loadLedger(board.stateDir), board.onBoard?.() ?? new Set());
  const read = readAll(board.stateDir);
  return [200, { at: board.now(), state: state as FilingState, groups: groupsIn(read, state as FilingState), counts: heldCounts(read.held), ...(chains.length > 0 && { chains }) } satisfies FilingsView];
}

/**
 * The groups of `state`: the held ones, then the released, then the dismissed, each only when asked for.
 * @param read the held filings and the marks
 * @param state the state asked for
 */
function groupsIn(read: Read, state: FilingState): FilingGroupView[] {
  const isAsked = (each: FilingState): boolean => state === each || state === "all";
  return [
    ...(isAsked("held") ? heldGroups(read.held) : []),
    ...(state === "gathered" ? heldGroups(read.held).filter(({ why }) => why === "gathered") : []),
    ...(isAsked("released") ? releasedGroups(read) : []),
    ...(isAsked("dismissed") ? [...dismissedGroups(read), ...droppedGroups(read)] : []),
  ];
}

/**
 * The held filings as groups.
 * @param held the filings that wait
 */
const heldGroups = (held: readonly HeldEntry[]): FilingGroupView[] => groupHeld(held).map((group) => ({ ...group, state: "held" }));

/**
 * Each released id that is not still waiting, with the filings merged into it, as a group.
 * @param read the held filings and the marks
 */
function releasedGroups(read: Read): FilingGroupView[] {
  const { entries, marks, held } = read;
  const waiting = new Set(held.map(({ id }) => id));
  return Object.entries(marks.released).filter(([id]) => !Object.hasOwn(marks.dismissed, id) && !Object.hasOwn(marks.merged, id) && !waiting.has(id)).map(([id, at]) => {
    const merged = Object.entries(marks.merged).filter(([, into]) => into === id).map(([member]) => entryOf(entries, member));
    const { members, ...group } = groupOf([entryOf(entries, id), ...merged]);
    return { ...group, members: members.toSorted((a, b) => Number(b.id === id) - Number(a.id === id)), id, state: "released", at };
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
const droppedGroups = (read: Read): FilingGroupView[] => Object.entries(read.dropped).filter(([id]) => !Object.hasOwn(read.marks.released, id)).map(([id, { at, reason, title, runKey }]) =>
  ({ ...groupOf([{ id, title, runKey, why: "cap", escalation: null, since: null }]), state: "dismissed", at, reason }));

/**
 * The entry of `id` in the last held filings, or one made of the id when the pass no longer holds it, for a mark whose filing was dropped.
 * @param entries the last held filings
 * @param id a marked id
 */
function entryOf(entries: readonly HeldEntry[], id: string): HeldEntry {
  return entries.find((entry) => entry.id === id) ?? { id, title: id, runKey: id.startsWith("found:") ? (id.split(":", 2)[1] ?? null) : null, why: "cap", escalation: null, since: null };
}
