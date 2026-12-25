import type { ReviewerBoard } from "./manifest.types.ts";
/** What a board names of itself: the rest of a {@link ReviewerBoard} is core's own functions. */
export type BoardCollaborators = Pick<ReviewerBoard, "session" | "run" | "codeHost" | "clones" | "instance" | "heads"> & Partial<Pick<ReviewerBoard, "seen" | "tmpBase" | "runAsync">>;
