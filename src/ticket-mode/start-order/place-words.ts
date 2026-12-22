// @ts-check
/** module: a queued run's place for the next free slot in the words `board_status` prints (HEY-276) -- PURE */
import type { StartPlace } from "../board-view/view-types-and-filters.ts";

/** What the status says of a run that keeps the slot its planner held. */
const KEEPS_SLOT = "its planner's slot is kept for step 1 while its plan and blockers are read";

/** What the status says of a queued run at `startPlace`, such as `2nd for a free slot: high, a feedback round`, or that its planner's slot is kept for it. PURE. */
export const placeWords = (startPlace: StartPlace): string =>
  startPlace.keepsSlot === true ? KEEPS_SLOT : `${startPlace.place === 1 ? "next" : ordinal(startPlace.place)} for a free slot: ${startPlace.reason}`;

/** The whole number `count` as an ordinal: 2nd, 3rd, 11th, 21st. PURE. */
function ordinal(count: number): string {
  const isTeen = count % 100 >= 11 && count % 100 <= 13;
  const suffix = isTeen ? undefined : ["th", "st", "nd", "rd"][count % 10];
  return `${count}${suffix ?? "th"}`;
}
