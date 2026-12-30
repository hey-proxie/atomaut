// @ts-check
/**
 * `POST /api/filings/release`: a person's mark that files a held filing past the daily cap. It takes one `id` or several `ids` (HEY-265), all or nothing. A released filing that the ticket writer or the tracker has not taken yet is listed as held, and says what it waits for.
 */
import { loadUpkeep } from "../../tracker-upkeep/state.ts";
import { declinedIn } from "../descent/declined.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { saveMarks, withMerged, withReleased } from "../held/marks.ts";
import type { FilingMarks } from "../held/marks.types.ts";
import type { Answer, Body, FilingsBoard, NamedGroup, ReleasableIn } from "../route.types.ts";
import { answerFor, movedRefusal, refuse } from "./answers.ts";
import { readAll } from "./held-read.ts";
import { limitHoldOf } from "./limit-hold.ts";
import { HELD_ONLY, namedGroups, othersOf } from "./named.ts";

/**
 * `POST /api/filings/release`: the group of each filing named is marked for filing, past the daily cap, at the pass's next run. One id that is refused refuses them all, and nothing is marked.
 * @param board the board's state and clock
 * @param body the request's JSON: `id`, or `ids`
 */
export function release(board: FilingsBoard, body: Body): Answer {
  const { marks, held } = releasableIn(board.stateDir);
  const named = namedGroups(held, body, HELD_ONLY);
  if ("refusal" in named) return named.refusal;
  const moved = named.groups.find(({ group }) => group.why === "moved");
  if (moved !== undefined) return refuse(409, movedRefusal(held.find(({ id }) => id === moved.id) as HeldEntry));
  return releasedAnswer(board, named.groups, marks);
}

/**
 * Mark each of `groups` released at the board's time, with the marks of its others merged into it, and say what each released.
 * @param board the board's state and clock
 * @param groups the groups named, each with its id
 * @param marks the marks as they stand
 */
function releasedAnswer(board: FilingsBoard, groups: readonly NamedGroup[], marks: FilingMarks): Answer {
  const at = board.now();
  const upkeep = loadUpkeep(board.stateDir);
  let next = marks;
  for (const each of groups) next = withMerged(withReleased(next, each.id, at), othersOf(each), each.id);
  saveMarks(board.stateDir, next);
  const limitOf = limitHoldOf(board, upkeep);
  return answerFor(groups.map((each) => ({ sentence: releasedWords(each, limitOf(each.id)), group: { ...each.group, id: each.id, state: "released", at } })));
}

/**
 * What a release can name in `stateDir`, and the person's marks: the filings that wait, and those a decision dropped that are not released yet (HEY-324).
 * @param stateDirectory the board's state directory
 */
function releasableIn(stateDirectory: string): ReleasableIn {
  const { marks, held, dropped } = readAll(stateDirectory);
  const unreleased = declinedIn(dropped).filter(([id]) => !Object.hasOwn(marks.released, id));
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
