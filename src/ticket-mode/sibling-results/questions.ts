/**
 * The one question to ask now for each shared reason (HEY-720). It counts and quotes open places alone, and is asked once {@link MIN_PLACES} of them give the reason. A dismissal covers the places it was shown: the same parent and kind is asked again, under a numbered id, once as many open places that no dismissal covers give it. PURE.
 */
import { releasedIds } from "../board-filing/held/marks.ts";
import type { Dismissal, FilingMarks } from "../board-filing/held/marks.types.ts";
import { coveredBy, distinctPlaces } from "./places.ts";
import { canAsk, foundIn, proposalOf, reasonsOf } from "./proposal.ts";
import { MIN_PLACES } from "./reasons.ts";
import type { Decided, LeftoversFile, Proposal, Reason, Rounds, SharedFound, SharedPlace } from "./sibling-results.types.ts";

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
  const reason = isDecided ? everyPlaceOf(saved, dismissals.length === 0 ? files : files.filter(canAsk)) : asked;
  if (reason === undefined) return null;
  const shown = dismissals.flatMap(({ at, places }) => places ?? savedBy(files, saved.id, at));
  const places = unshownPlaces(reason, shown, { isDecided });
  return places === null ? null : proposalOf({ ...reason, id, places }, dismissals.length === 0 ? undefined : distinctPlaces(shown));
}

/** The places of `reason` that a round asks about, no dismissal having `shown` them: the open ones, once there are enough; for a round a person `isDecided` on, whatever is left. */
function unshownPlaces(reason: Reason, shown: readonly string[], { isDecided }: Decided): readonly SharedPlace[] | null {
  const isShown = coveredBy(shown);
  const unshown = reason.places.filter(({ name }) => !isShown(name));
  const open = unshown.filter((place) => place.open);
  if (!isDecided) return open.length >= MIN_PLACES ? open : null;
  if (open.length > 0) return open;
  return unshown.length > 0 ? unshown : null;
}

/** The `reason` with every place any of `files` saved for it, each as the newest says it: what a person released or merged is not cut to what the newest file holds. */
function everyPlaceOf(reason: Reason, files: readonly LeftoversFile[]): Reason {
  const newestFirst = foundFor(files.toSorted((a, b) => b.at - a.at), reason.id).flatMap(({ places }) => places);
  const places = newestFirst.filter(({ name }, index) => !coveredBy(newestFirst.slice(0, index).map((place) => place.name))(name));
  return { ...reason, places };
}

const foundFor = (files: readonly LeftoversFile[], id: string): SharedFound[] => files.flatMap(foundIn).filter((found) => found.id === id);

/** The dismissals of the rounds of `id` among those `dismissed`, in order, up to the first round that is not. */
function dismissalsOf(id: string, { dismissed }: FilingMarks): Dismissal[] {
  const found: Dismissal[] = [];
  while (Object.hasOwn(dismissed, roundId(id, found.length + 1))) found.push(dismissed[roundId(id, found.length + 1)]);
  return found;
}

/** What a dismissal that kept no places covers: every place of `id` that `files` held at or before its `time`, in what they hold now or held before they were saved again. */
function savedBy(files: readonly LeftoversFile[], id: string, time: number): string[] {
  const asSaved = files.flatMap((file) => (file.earlier === undefined ? [file] : [file, { ...file, ...file.earlier }]));
  return foundFor(asSaved.filter(({ at }) => at <= time), id).flatMap(({ places }) => places.map(({ name }) => name));
}
