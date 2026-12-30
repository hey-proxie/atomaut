import type { BoardClient } from "../board/board-client.types.ts";
import type { ToolAnswer } from "../protocol.types.ts";
import type { Arguments } from "../tool-arguments.types.ts";

/** What the read tools need: the board, and the clock their "ago" and "since" are read against. */
export type ReadDependencies = Readonly<{ board: BoardClient; now: () => number }>;

/** The read a `readTool` answers with: the dependencies, and the arguments of the call. */
export type ReadRun = (dependencies: ReadDependencies, commandArguments: Arguments) => Promise<ToolAnswer>;
