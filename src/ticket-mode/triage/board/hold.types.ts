/** Types of `hold.ts`. */
/** Whether the board holds its starts back now. */
export type IsHeld = () => boolean;

export type Hold = Readonly<{
  /** Reads the hold again, and whether it holds or held before. */
  ask: () => boolean;
  /** Whether it was found held. */
  wasHit: () => boolean;
}>;
