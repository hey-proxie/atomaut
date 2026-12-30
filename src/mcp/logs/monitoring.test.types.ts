import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool } from "../protocol.types.ts";

/** A test's board, and the paths it was asked. */
export type BoardRig = Readonly<{ client: BoardClient; asked: string[] }>;

/** The tool over a test's board: its call, and what the board was asked. */
export type ToolRig = Readonly<{ run: Tool["call"]; asked: string[] }>;
