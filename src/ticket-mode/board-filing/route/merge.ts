// @ts-check
/**
 * `POST /api/filings/merge`: the filings a person names are marked as one.
 */
import { loadUpkeep } from "../../tracker-upkeep/state.ts";
import { groupOf } from "../held/held.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { isTicketKey, saveMarks, withMerged } from "../held/marks.ts";
import type { Answer, Body, FilingActionView, FilingsBoard, Merged, ResolvedId } from "../route.types.ts";
import { movedRefusal, refuse } from "./answers.ts";
import { readAll } from "./held-read.ts";
import { limitHoldOf } from "./limit-hold.ts";
import { HELD_ONLY, resolve } from "./named.ts";

/** How many filings one merge takes. */
export const MERGE_MIN = 2;

export const MERGE_MAX = 20;

/**
 * `POST /api/filings/merge`: the filings of `ids` are marked as one, filed as `into`, which is one of them or a ticket's key.
 * @param board the board's state and clock
 * @param body the request's JSON: `ids` and `into`
 */
export function merge(board: FilingsBoard, body: Body): Answer {
  const { marks, held } = readAll(board.stateDir);
  const ids = resolvedIds(held, body);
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
function mergedView(held: readonly HeldEntry[], merged: Merged): FilingActionView {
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
 * @param body the request's JSON
 * @param body.ids what the caller named
 * @param body.into what they are merged into: into a ticket's key one id is enough (HEY-674)
 */
function resolvedIds(held: readonly HeldEntry[], { ids, into }: Body): readonly string[] | Answer {
  const least = typeof into === "string" && isTicketKey(into) ? 1 : MERGE_MIN;
  if (!Array.isArray(ids) || ids.length < least || ids.length > MERGE_MAX) return refuse(400, `ids must name ${least} to ${MERGE_MAX} held filings`);
  const resolved = (ids as unknown[]).map((named) => resolve(held, named, HELD_ONLY.unknown));
  const refused = resolved.find((each) => "refusal" in each);
  if (refused !== undefined && "refusal" in refused) return refused.refusal;
  const found = [...new Set(resolved.map((each) => (each as ResolvedId).id))];
  return found.length < least ? refuse(400, `ids must name ${least} to ${MERGE_MAX} different held filings`) : found;
}

/**
 * Whether `value` is a list of ids, and not a refusal.
 * @param value what {@link resolvedIds} answered
 */
const isIds = (value: readonly string[] | Answer): value is readonly string[] => typeof value[0] === "string";
