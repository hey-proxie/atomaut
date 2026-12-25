import type { Readable, Writable } from "node:stream";

/** What a tool answers: its text, and whether it is a refusal. */
export type ToolAnswer = Readonly<{ text: string; isError?: boolean }>;

/** A tool as the server lists and calls it. `inputSchema` is plain JSON Schema. */
export type Tool = Readonly<{
  name: string;
  title: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
  /** MCP's hints: a read tool is `readOnlyHint`, a tool that stops or removes work is `destructiveHint`. */
  annotations?: Readonly<Record<string, boolean>>;
  call(commandArguments: Readonly<Record<string, unknown>>): Promise<ToolAnswer>;
}>;

/** The server's name and version, as `initialize` answers them. */
export type ServerInfo = Readonly<{ name: string; version: string }>;

/** One reply the server writes back: a JSON-RPC object. */
export type Reply = Readonly<Record<string, unknown>>;

/** What `serveStdio` serves: the streams, the tools, and the name and version `initialize` reports. */
export type ServeOptions = Readonly<{ input: Readable; output: Writable; tools: readonly Tool[]; info: ServerInfo }>;

/** A request that is not a tool call: its id, its method, and its parameters. */
export type NoCallRequest = Readonly<{ id: unknown; method: string; params: Readonly<Record<string, unknown>> }>;

/** The JSON value of one line read from stdin, wrapped so that `null` is told from a line that is not JSON. */
export type ParsedJsonLine = Readonly<{ message: unknown }>;

/** A call of a tool, or of the step that runs one: it gives the answer, or throws the sentence to refuse with. */
export type ToolRun = () => Promise<ToolAnswer>;

/** What the answers of `serveStdio` are given: the tools, the output, and the answers still under way by id. */
export type LineServer = Readonly<{ tools: readonly Tool[]; info: ServerInfo; output: Writable; pending: Map<number, Promise<void>> }>;

/** The shape of a JSON-RPC request before it is checked. */
export type RequestMessage = Readonly<{ jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }>;
