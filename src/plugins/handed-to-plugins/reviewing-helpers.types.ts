import type { Active } from "../active.types.ts";
import type { ReviewerBoard, ReviewerHelpers } from "../manifest/reviewer.types.ts";
/** What a board names of itself: the rest of a {@link ReviewerBoard} is core's own functions. */
export type BoardCollaborators = Pick<ReviewerBoard, "session" | "run" | "codeHost" | "clones" | "instance" | "heads"> & Partial<Pick<ReviewerBoard, "seen" | "tmpBase" | "memoryFolders" | "scopePane" | "runAsync" | "originOf">>;


/** The helpers handed out before a board is active, and the hook that activates them once it is. */
export type ReviewingBeforeActivation = Readonly<{ reviewing: ReviewerHelpers; activated: (active: Pick<Active, "codeHost">) => void }>;
