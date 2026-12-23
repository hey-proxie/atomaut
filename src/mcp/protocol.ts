// @ts-check
/**
 * stdout carries nothing else, so every log line goes to stderr.
 */
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { BoardPending, noted } from "./board-pending.ts";

/** The protocol versions this server speaks, newest first: a client that asks for one of them is answered in it, any other in the newest. */
export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;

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
  call(args: Readonly<Record<string, unknown>>): Promise<ToolAnswer>;
}>;

/** The server's name and version, as `initialize` answers them. */
export type ServerInfo = Readonly<{ name: string; version: string }>;

type Message = Readonly<{ jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }>;
type Reply = Readonly<Record<string, unknown>>;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

const errorReply = (id: unknown, code: number, message: string): Reply => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const resultReply = (id: unknown, result: unknown): Reply => ({ jsonrpc: "2.0", id, result });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The tool list as `tools/list` answers it. PURE.
 *
 * @param tools the tools the server serves
 */
const listed = (tools: readonly Tool[]) => ({ tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, ...(annotations ? { annotations } : {}) })) });

/**
 * Serve `tools` on `input` and `output` until `input` ends. Each request is answered as it is read; replies may come back out of order, as JSON-RPC allows, matched by `id`.
 * The protocol is written by hand, with no SDK, because atomaut ships from a git tag with no registry install step and keeps its runtime dependencies few.
 * Each reply leaves the set of replies still under way once it is written, so a long session holds only the calls in flight.
 *
 * @param given the transport's streams, tools and server details
 * @param given.input the stream the requests are read from
 * @param given.output the stream the replies are written to
 * @param given.tools the tools the server lists and calls
 * @param given.info the server's name and version, as `initialize` answers them
 */
export async function serveStdio({ input, output, tools, info }: Readonly<{ input: Readable; output: Writable; tools: readonly Tool[]; info: ServerInfo }>): Promise<void> {
  const pending = new Set<Promise<void>>();
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const replied: Promise<void> = replyToLine(line, tools, info).then((reply) => {
      if (reply !== null) output.write(`${JSON.stringify(reply)}\n`);
    }).finally(() => pending.delete(replied));
    pending.add(replied);
  }
  await Promise.all(pending);
}

/**
 * The reply to one line read from stdin: a line that is not JSON is a parse error, a blank line nothing.
 *
 * @param line the line read from stdin
 * @param tools the tools the server serves
 * @param info the server's name and version
 */
async function replyToLine(line: string, tools: readonly Tool[], info: ServerInfo): Promise<Reply | null> {
  if (line.trim() === "") return null;
  const parsed = parsedJson(line);
  return parsed === null ? errorReply(null, PARSE_ERROR, "a line that is not JSON") : replyTo(parsed.message, tools, info);
}

/**
 * The JSON value `line` holds, wrapped so that a line reading `null` is told from one that is not JSON, which answers null. PURE.
 *
 * @param line the line read from stdin
 */
function parsedJson(line: string): Readonly<{ message: unknown }> | null {
  try {
    return { message: JSON.parse(line) };
  } catch {
    return null;
  }
}

/**
 * The reply to one request, or null for a notification, which is never answered.
 *
 * @param message the parsed request, as the client sent it
 * @param tools the tools the server serves
 * @param info the server's name and version
 */
export async function replyTo(message: unknown, tools: readonly Tool[], info: ServerInfo): Promise<Reply | null> {
  if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") return errorReply((message as Message)?.id, INVALID_REQUEST, "not a JSON-RPC 2.0 request");
  const { id, method } = message;
  const params = isObject(message.params) ? message.params : {};
  if (id === undefined) return null;
  if (method === "initialize") return resultReply(id, { protocolVersion: negotiatedVersion(params.protocolVersion), capabilities: { tools: { listChanged: false } }, serverInfo: info });
  if (method === "ping") return resultReply(id, {});
  if (method === "tools/list") return resultReply(id, listed(tools));
  if (method !== "tools/call") return errorReply(id, METHOD_NOT_FOUND, `no method ${method}`);
  const tool = tools.find(({ name }) => name === params.name);
  if (tool === undefined) return errorReply(id, INVALID_PARAMS, `no tool ${String(params.name)}: tools/list names them`);
  return resultReply(id, await callTool(tool, isObject(params.arguments) ? params.arguments : {}));
}

/**
 * The answer to `tools/call`: the tool's text as MCP content. A tool's refusal is a result with `isError: true` and its sentence, which the agent reads; MCP keeps protocol errors for a message the server cannot take, such as an unknown method or tool.
 *
 * @param tool the tool being called
 * @param args the arguments the call gave
 */
async function callTool(tool: Tool, args: Readonly<Record<string, unknown>>): Promise<Reply> {
  const answer = unknownArgsRefusal(tool, args) ?? await answerOrRefusal(() => tool.call(args));
  return { content: [{ type: "text", text: answer.text }], isError: answer.isError === true };
}

/**
 * The refusal of a call whose `args` give `tool` an argument its schema does not name, so that none is dropped in silence, or null when it knows them all. PURE.
 *
 * @param tool the tool being called
 * @param args the arguments the call gave
 */
function unknownArgsRefusal(tool: Tool, args: Readonly<Record<string, unknown>>): ToolAnswer | null {
  const known = Object.keys(tool.inputSchema.properties ?? {});
  const unknown = Object.keys(args).filter((name) => !known.includes(name));
  if (unknown.length === 0) return null;
  const takes = known.length === 0 ? "no arguments" : known.join(", ");
  return { text: `refused: ${tool.name} does not know ${unknown.join(", ")}, so nothing was done. It takes ${takes}`, isError: true };
}

/**
 * `run`, with anything it throws answered as a refusal in the thrown sentence: a board's refusal, an argument's, or why the board was not reached. A write the board has not finished is no refusal. Every tool is called through it.
 *
 * @param run the call to answer, which may throw
 */
export async function answerOrRefusal(run: () => Promise<ToolAnswer>): Promise<ToolAnswer> {
  const { answer, note } = await noted(() => answerOrThrown(run));
  return note === "" ? answer : { ...answer, text: `${answer.text}${note}` };
}

/**
 * What `run` answers, or the sentence it threw.
 *
 * @param run the call to answer, which may throw
 */
async function answerOrThrown(run: () => Promise<ToolAnswer>): Promise<ToolAnswer> {
  try {
    return await run();
  } catch (error) {
    return { text: String((error as Error)?.message ?? error), isError: !(error instanceof BoardPending) };
  }
}

/**
 * The version `initialize` answers: the client's own when this server speaks it, else the newest. PURE.
 *
 * @param asked the version the client asked for, whatever it is
 */
export function negotiatedVersion(asked: unknown): string {
  return (PROTOCOL_VERSIONS as readonly unknown[]).includes(asked) ? (asked as string) : PROTOCOL_VERSIONS[0];
}
