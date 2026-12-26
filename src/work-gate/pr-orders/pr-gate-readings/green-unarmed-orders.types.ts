/** A pull request the gate tried to arm and did not, and why. */
export type UnarmedRef = { number: number; why: string; };

/**
 * agent-org#488: WHAT THE GATE KNOWS OF THE QUEUE WHEN IT SENDS `pr-green-unarmed`, which is the fork the order's own reasoning turns on.
 * `numbers` are the pull requests still unarmed; `of` is how many CANDIDATES (green, unheld, not conflicting) the tick had and `armed` how many of them
 * the API says ARE armed; `tried` are the ones the gate ran the arming command on and which it could not arm, each with why. A bare list is "the gate
 * did not look": today's order, unchanged.
 */
export type UnarmedFacts = { numbers: number[]; of?: number; armed?: number; tried?: UnarmedRef[];
  /** agent-org#1502: the ones the gate did NOT try to arm because the org-side acceptance verdict is not a pass at their head, each with why. A subset of `numbers`. */
  withheld?: UnarmedRef[]; };

/** The repository a green-unarmed order is about: its key for the subject refs, and its name for the hand-arm command. */
export type ScopeRef = { key: string; repo: string; };

/** The order the green-unarmed pull requests produce. */
export type GreenUnarmedOrder = {
  session: string; cause: string; subject: string; discriminator: string;
  prompt: string; causeKey: string;
};

/** The count, attempts and holds the green-unarmed prompt's count sentence is built from. */
export type UnarmedCountInput = { unarmed: number; of: number | undefined; armed: number | undefined; tried: UnarmedRef[]; key: string; withheld?: UnarmedRef[]; };
