import type { Move, Part } from "../after-merge-move.types.ts";
import type { bulletsOf } from "./done-when.ts";

/** The Before-merge part and the After-merge part a move is taken between. */
export type PartPair = Readonly<{ before: Part; after: Part | null }>;

/** A Before-merge bullet one of the moves names, with the move. */
export type Moving = ReturnType<typeof bulletsOf>[number] & Readonly<{ move: Move }>;
