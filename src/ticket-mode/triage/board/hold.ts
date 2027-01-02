/**
 * No session and no second read of a run is asked once the board holds its starts back (HEY-675): the hold is read again before each.
 */
import type { Seams } from "../triage.types.ts";
import type { Hold, IsHeld } from "./hold.types.ts";
import type { TriageSweepDependencies } from "./sweep.types.ts";

/** What a session or a second read asked while starts are held back answers, without being asked. */
const HELD = "starts are held back, so it was not asked";

/**
 * Whether the board starts nothing now: its queue is paused, or an allowance, a login or the host's load holds starts back.
 * @param dependencies what reads the queue and the hold
 */
export const isNothingStarted = (dependencies: TriageSweepDependencies): boolean => dependencies.queue().paused || dependencies.held();

/** The hold of one run over `isHeld`: once it was found held, it stays so. */
export function holdOf(isHeld: IsHeld): Hold {
  let wasHit = false;
  return {
    wasHit: () => wasHit,
    ask: () => {
      wasHit ||= isHeld();
      return wasHit;
    },
  };
}

/**
 * `seams` that ask no session and no second reader once `hold` is found held.
 * @param seams the run's outside things
 * @param hold the run's hold
 */
export function heldBack(seams: Seams, hold: Hold): Seams {
  const unasked = { text: "", usd: 0, error: HELD };
  return {
    ...seams,
    probe: async (folder, maxUsd) => (hold.ask() ? { ...unasked, isConfined: false } : seams.probe(folder, maxUsd)),
    judge: async (prompt, folder, maxUsd) => (hold.ask() ? unasked : seams.judge(prompt, folder, maxUsd)),
    group: async (prompt, maxUsd) => (hold.ask() ? unasked : seams.group(prompt, maxUsd)),
    secondRead: async (prompt, folder) => secondReadUnlessHeld(seams, hold, [prompt, folder]),
  };
}

async function secondReadUnlessHeld({ secondRead }: Seams, hold: Hold, given: Parameters<Seams["secondRead"]>): ReturnType<Seams["secondRead"]> {
  if (hold.ask()) throw new Error(HELD);
  return secondRead(...given);
}
