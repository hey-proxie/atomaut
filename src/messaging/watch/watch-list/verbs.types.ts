import type { createWatchList } from "./list.ts";

/** What a `watch` command is performed with. */
export type PerformInput = { watches: ReturnType<typeof createWatchList>; verb: string; positionals: string[]; ref: string | undefined; };

/** What a command gives back: the lines it prints and its exit code. */
export type CommandResult = { lines: string[]; code: number; };
