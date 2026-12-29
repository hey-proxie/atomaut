import type { collect } from "./board-data.ts";

/** Everything the board document reads, as `collect` gathers it. */
export type BoardData = ReturnType<typeof collect>;
