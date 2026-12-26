import type { BoardClient } from "./board/board-client.types.ts";
import type { ServiceControl } from "./host-tools/restart-tool.types.ts";

/** The options `boardTools` takes: the clock, the page's board client and the host's services. */
export type BoardToolOptions = { now?: () => number; page?: BoardClient; services?: ServiceControl };

/** The host file's address and the board key, as the server test names them. */
export type HostAndKey = Readonly<{ host: string; key: string }>;

/** One text block of a tool's answer. */
export type TextBlock = { text: string };

/** A tool's answer as the server sends it back. */
export type ToolReply = Readonly<{ isError: boolean; content: readonly TextBlock[] }>;

/** A reply line that carries a tool's answer under result. */
export type RpcToolResult = { result: ToolReply };
