import type { BoardClient } from "./board-client.types.ts";
import type { ServiceControl } from "./restart-tool.types.ts";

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

/** What a child server printed and how it ended. */
export type ChildRun = Readonly<{ code: number | null; stdout: string; stderr: string }>;

/** A reply line with its id and result, as the server answers a call. */
export type RpcReply = { id: number; result: Record<string, unknown> };

/** A named item of a reply, such as a server or a tool. */
export type NamedItem = { name: string };

/** A board that can be closed once a test is done with it. */
export type ClosableBoard = Readonly<{ close: () => Promise<void> }>;
