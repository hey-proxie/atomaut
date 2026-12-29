import type { BoardClient } from "../board/board-client.types.ts";
import type { ToolAnswer } from "../protocol.types.ts";
import type { Arguments } from "../tool-arguments.types.ts";

/** What the action tools need: the board. */
export type ActionDependencies = Readonly<{ board: BoardClient }>;

/** One tool's run: what it does with the arguments of its call. */
export type ToolRun = (toolArguments: Arguments) => Promise<ToolAnswer>;
