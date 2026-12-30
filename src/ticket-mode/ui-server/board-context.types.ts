import type { boardContext } from "./board-context.ts";

/** The state the board's request handlers share: its dependencies, and what they are built from. */
export type BoardContext = ReturnType<typeof boardContext>;
