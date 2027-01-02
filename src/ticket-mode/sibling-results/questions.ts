/**
 * The one question to ask now for each shared reason (HEY-720). A dismissal covers the places it was shown: the same parent and kind is asked again, under a numbered id, once {@link MIN_PLACES} open places that no dismissal covers give the reason. PURE.
 */
import { releasedIds } from "../board-filing/held/marks.ts";
import type { Dismissal, FilingMarks } from "../board-filing/held/marks.types.ts";
import { coveredBy, distinctPlaces } from "./places.ts";
import { canAsk, foundIn, proposalOf, reasonsOf } from "./proposal.ts";
import { MIN_PLACES } from "./reasons.ts";
import type { LeftoversFile, Proposal, Rounds } from "./sibling-results.types.ts";

/**
 * The questions of `files` as a person's `marks` leave them, at most one for each parent and kind. A round a person released or merged is still answered from files that may no longer ask, so that it is not lost.
 */
export function questionsOf(files: readonly LeftoversFile[], marks: FilingMarks): Proposal[] {
  const asked = reasonsOf(files.filter(canAsk));
  return reasonsOf(files).values().toArray().flatMap((saved) => questionOf({ asked: asked.get(saved.id), saved, files, marks }) ?? []);
}

/** The id of the `round` of the shared reason `id`, the first being its own. */
const roundId = (id: string, round: number): string => (round === 1 ? id : `${id}:${round}`);

function questionOf({ asked, saved, files, marks }: Rounds): Proposal | null {
  const dismissals = dismissalsOf(saved.id, marks);
  const id = roundId(saved.id, dismissals.length + 1);
  const isDecided = releasedIds(marks).has(id) || Object.hasOwn(marks.merged, id);
  const reason = asked ?? (isDecided ? saved : undefined);
  if (reason === undefined) return null;
  if (dismissals.length === 0) return proposalOf(reason);
  const shown = dismissals.flatMap(({ at, places }) => places ?? savedBy(files, saved.id, at));
  const isShown = coveredBy(shown);
  const places = reason.places.filter(({ name, open }) => open && !isShown(name));
  return places.length >= (isDecided ? 1 : MIN_PLACES) ? proposalOf({ ...reason, id, places }, distinctPlaces(shown)) : null;
}

/** The dismissals of the rounds of `id` among those `dismissed`, in order, up to the first round that is not. */
function dismissalsOf(id: string, { dismissed }: FilingMarks): Dismissal[] {
  const found: Dismissal[] = [];
  while (Object.hasOwn(dismissed, roundId(id, found.length + 1))) found.push(dismissed[roundId(id, found.length + 1)]);
  return found;
}

/** What a dismissal that kept no places covers: every place of `id` in those of `files` saved at or before its `time`. */
const savedBy = (files: readonly LeftoversFile[], id: string, time: number): string[] =>
  files.filter(({ at }) => at <= time).flatMap(foundIn).filter((found) => found.id === id).flatMap(({ places }) => places.map(({ name }) => name));
