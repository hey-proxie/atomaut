import type { Answer } from "../../board-routes/index.types.ts";

/** The move the route answers with, as one call that writes the ticket's steps. */
export type MoveAction = () => Promise<Answer>;
