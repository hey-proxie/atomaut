/**
 * The phases of the map and its loops: what a node of the picture can be.
 *
 * NEVER A NODE FROM NOTHING. `boarded` is a node of the chairman's ten, and the store holds no event for it (a board status change is a GraphQL project field, and the store is
 * REST only), so it is drawn marked `not held` with no edge and no figure. A row whose GitHub events were not read has only its merge, and is counted apart.
 */
import type { Phase } from "./phases.types.ts";

export const PHASES: Phase[] = [
  { id: "filed", label: "filed" }, { id: "boarded", label: "boarded" }, { id: "claimed", label: "claimed" }, { id: "build", label: "build" }, { id: "verify", label: "verify" },
  { id: "pr", label: "PR" }, { id: "review", label: "review" }, { id: "ci", label: "CI" }, { id: "queue", label: "queue" }, { id: "merged", label: "merged" },
];
/** The phases the store holds no event for: drawn, and never given a step. */
export const NOT_HELD_PHASES = new Set(["boarded"]);
/** The loops, and the nodes the loop adds beside the ten. */
export const LOOPS = [
  { id: "review", label: "review -> rework -> review", via: "rework", from: "review" },
  { id: "queue", label: "queue -> eject -> queue", via: "eject", from: "queue" },
  { id: "compaction", label: "wake -> compaction", via: "compaction", from: "wake" },
];
