// @ts-check
/**
 * `POST /api/filings/dismiss`: a person drops a held filing, with one reason. A dismissal also takes a detector item `needs_attention` lists that is not held yet (`listed-detectors.ts`, HEY-327). It is dismissed alone. It takes one `id` or several `ids` (HEY-265), all or nothing. A shared reason's dismissal keeps the places it was shown, and covers no others (HEY-720).
 */
import { SAME_REASON_PREFIX } from "../../sibling-results/proposal.ts";
import { MIN_PLACES } from "../../sibling-results/reasons.ts";
import type { HeldEntry, HeldGroup } from "../held/held.types.ts";
import { saveMarks, withDismissed } from "../held/marks.ts";
import type { Dismissal, FilingMarks } from "../held/marks.types.ts";
import { loadLedger } from "../ledger.ts";
import { listedDetectors, settledWords } from "../listed-detectors.ts";
import type { Answer, Body, FilingsBoard, Unheld } from "../route.types.ts";
import { answerFor, refuse } from "./answers.ts";
import { readAll } from "./held-read.ts";
import { namedGroups } from "./named.ts";

/** The longest reason of a dismissal. */
export const REASON_CHARS = 500;

/**
 * `POST /api/filings/dismiss`: every filing of each named filing's group is marked dropped, with the person's one reason; a detector item not held yet is a group of its own. One id that is refused refuses them all, and nothing is marked.
 * @param board the board's state and clock
 * @param body the request's JSON: `id` or `ids`, and `reason`
 */
export function dismiss(board: FilingsBoard, body: Body): Answer {
  if (!isReason(body.reason)) return refuse(400, `reason must be one line of 1 to ${REASON_CHARS} characters`);
  const { marks, held } = readAll(board.stateDir);
  const named = namedGroups(held, body, unheldIn(board, marks, held));
  if ("refusal" in named) return named.refusal;
  const dismissal = { at: board.now(), reason: body.reason.trim() };
  const ids = named.groups.flatMap(({ group }) => group.members.map(({ id }) => id));
  let next = marks;
  for (const id of ids) next = withDismissed(next, [id], keptOf(held, id, dismissal));
  saveMarks(board.stateDir, next);
  return answerFor(named.groups.map(({ group }) => ({ sentence: dismissedWords(group), group: { ...group, state: "dismissed", ...dismissal } })));
}

/** The `dismissal` as it is kept for `id`: with the places that filing was shown, when it is `held` with any. */
function keptOf(held: readonly HeldEntry[], id: string, dismissal: Dismissal): Dismissal {
  const places = held.find((entry) => entry.id === id)?.places;
  return places === undefined ? dismissal : { ...dismissal, places };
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
const dismissedWords = (group: HeldGroup): string => `dismissed "${group.title}"${group.members.length === 1 ? "" : ` and ${group.members.length - 1} more like it`}: ${afterWords(group)}, and is listed under dismissed`;

const afterWords = ({ id }: HeldGroup): string => (id.startsWith(SAME_REASON_PREFIX) ? `the same reason is asked again once ${MIN_PLACES} new open places give it` : "it is never filed");

/**
 * Whether `reason` is one line of text, not empty, and no longer than a dismissal takes.
 * @param reason what the caller gave
 */
const isReason = (reason: unknown): reason is string => typeof reason === "string" && reason.trim() !== "" && reason.length <= REASON_CHARS && !/[\r\n]/.test(reason);
