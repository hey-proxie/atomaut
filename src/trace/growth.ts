import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sessionOf, transcriptFiles } from "../accounts/token-audit.ts";
import { isWake } from "../readings/wakes-per-row.ts";
import { ENV_ASSIGNMENT, SETUP_COMMANDS, baseName, segmentsOf, unquote } from "./shell-segments.ts";
import { readRecords, tokensOf } from "./store.ts";
import type { Rec } from "./store.ts";

/**
 * Growth is read from the transcripts, not the store: a turn stored before `toolCall` names no tool. A request writes the result of the tool before it to the cache, and only the next request reads it, so growth belongs to the request one earlier.
 */
export const DEFINITIONS = [
  "GROWTH (measured): a request's `cacheRead` less the previous request's, in the same thread. It is the tokens the previous request wrote to the cache, which a later request then pays to read.",
  "ATTRIBUTION: the tool called by the request BEFORE the one that wrote the tokens (two requests before the one measured), because a write is read one request late. `mixed` when that request called more than one distinct tool, `(prompt)` when an order or prompt came between, `(start of window)` when the writer was the first request of its window (the system prompt and, after a compaction, the summary).",
  "NOT DERIVABLE (never 0): the first request of a thread; the first after a compaction or a clear; a request whose `cacheRead` fell; a request whose predecessor's fell (the window was rewritten to the cache).",
  "THREAD: the main thread and a subagent's sidechain are separate sequences. Only the main thread is counted into a session's growth.",
  "POPULATION: the main-thread requests of transcripts whose session is named by their first order, in a window of the request's own time.",
];

/**
 * Why a request has no growth. A negative difference is not a tool's doing, and the request after a rewrite holds the whole window, so neither is 0.
 */
export const NOT_DERIVABLE = ({
  FIRST: "first", AFTER_COMPACTION: "after-compaction", AFTER_CLEAR: "after-clear", SHRANK: "cache-shrank", REWRITTEN: "cache-rewritten",
} as const);

export const START_OF_WINDOW = "(start of window)";
export const PROMPT = "(prompt)";
export const MIXED = "mixed";
/** The by-command labels that are not a command: a request that ran several different commands in parallel, and a command the splitter cannot read. */
export const SEVERAL_COMMANDS = "(several commands)";
export const UNPARSED = "(unparsed)";

export type Message = { id: string; first: number; last: number; thread: "main" | "side"; tools: string[]; commands: string[]; cacheRead: number; at: number; };
export type Request = { session: string; thread: "main" | "side"; id: string; at: number; cacheRead: number; growth: number | null; reason: string | null; tool: string | null; calls: string[]; commands: string[]; };

/**
 * One name per tool call the record's blocks make.
 * @param record the transcript record
 */
const toolNamesOf = (record: any): string[] => (Array.isArray(record?.message?.content) ? record.message.content : [])
  .filter((block: { type?: string; }) => block?.type === "tool_use").map((block: { name?: string; }) => String(block.name));

/**
 * The command of each Bash call the record's blocks make ("" for a call whose input names none, which reads as unparsed)
 * @param record the transcript record
 */
const bashCommandsOf = (record: any): string[] => (Array.isArray(record?.message?.content) ? record.message.content : [])
  .filter((block: { type?: string; name?: string; }) => block?.type === "tool_use" && block.name === "Bash")
  .map((block: { input?: { command?: unknown; }; }) => (typeof block.input?.command === "string" ? block.input.command : ""));

/** `tools` are the tools one request called. */
const toolLabel = (tools: string[]): string => {
  const distinct = [...new Set(tools)];
  return distinct.length === 1 ? distinct[0] : MIXED;
};

type ThreadState = { prior: Message; writer: string; writerCalls: string[]; writerCommands: string[]; priorShrank: boolean; };

const requestOf = (session: string, message: Message, fields: Partial<Request>): Request => ({
  session, thread: message.thread, id: message.id, at: message.at, cacheRead: message.cacheRead, growth: null, reason: null, tool: null, calls: [], commands: [], ...fields,
});

/**
 * The command of a Bash call, for `--by-command`: its first command's first word, and for `gh`, `git`, `pnpm` their first subcommand, since `git status` and `git log` are not one thing to cap.
 * A piped or chained line is its first command, so a request is never split across two names. Setup (an assignment, `export`, `set`, a `cd <dir> &&`) names nothing to cap, so it is skipped.
 * A command the splitter cannot read is `(unparsed)` and keeps its tokens there, never under another's name.
 */
const COMMAND_NAME = /^[\w./~@[-]/;
const SUBCOMMAND_TOOLS = new Set(["gh", "git", "pnpm"]);
/** Flags of those tools that take a value, which the first subcommand lies past (`git -C <dir> status`, `gh -R <repo> pr list`, `pnpm --filter <pkg> test`). */
const VALUE_FLAGS = new Set(["-C", "-c", "-R", "--repo", "--git-dir", "--work-tree", "--filter", "-F", "--dir"]);

const PERCENT = 100;
const pct = (fraction: number) => `${(fraction * PERCENT).toFixed(1)}%`;
const thousands = (n: number) => n.toLocaleString("en-US");

const TOP_SESSIONS = 15;
const TOP_COMMANDS = 30;
const OTHER_COMMANDS = "(other commands)";

type Query = { from: number; to: number; root: string; sessions: string; };

export function main() {
  refuseUnknownFlags(["--from", "--to", "--root", "--sessions", "--by-command"], { entry: import.meta.url, command: "node src/trace/growth.ts" });
  const query = parseArgs(process.argv.slice(2));
  const { requests, transcripts } = readGrowth(query);
  const byCommand = process.argv.includes("--by-command") ? { byCommand: true as const } : {};
  process.stdout.write(`${renderGrowth(summarise(requests), { ...query, transcripts, ...byCommand })}\n`);
}

/**
 * Every request in the window of every transcript whose seat matches. A transcript last written before `from` cannot hold one, and is not read.
 * @param input the window to read, and which transcripts to read
 * @param input.from the window's start
 * @param input.to the window's end, which is not read
 * @param input.root the directory of transcripts
 * @param input.sessions a pattern the session's name must match
 */
export function readGrowth({ from, to, root, sessions }: Query): { requests: Request[]; transcripts: number; } {
  const wanted = new RegExp(sessions);
  const read = [...transcriptFiles(root)].map((file) => requestsInWindow(file, { from, to, wanted })).filter((requests) => requests !== null);
  return { requests: read.flat(), transcripts: read.length };
}

/** The requests of `file` from `from` to before `to`, or `null` when it is no transcript of a session `wanted` matches that was written since `from`. */
function requestsInWindow(file: string, { from, to, wanted }: { from: number; to: number; wanted: RegExp; }): Request[] | null {
  if (statSync(file).mtimeMs < from) return null;
  const text = readFileSync(file, "utf8");
  const session = sessionOfTranscript(text);
  if (session === null || !wanted.test(session)) return null;
  return requestsOf(text, session).filter((request) => request.at >= from && request.at < to);
}

/**
 * Every request of a transcript with its growth. `session` names the seat; a request's growth is read against the previous request of ITS thread, so a subagent's are not between the parent's.
 * `text` is one transcript.
 * The parent pays for a subagent only through the tool result it returns, which is attributed to `Agent`.
 */
export function requestsOf(text: string, session: string): Request[] {
  const { records } = readRecords(text);
  const states: { main: ThreadState | null; side: ThreadState | null; } = { main: null, side: null };
  return messagesOf(records).map((message) => {
    const { request, next } = stepOf({ records, session, state: states[message.thread], message });
    states[message.thread] = next;
    return request;
  });
}

function stepOf({ records, session, state, message }: { records: Rec[]; session: string; state: ThreadState | null; message: Message; }): { request: Request; next: ThreadState; } {
  const reset = state === null ? NOT_DERIVABLE.FIRST : breakBetween(records, { from: state.prior.last, to: message.first, side: message.thread === "side" });
  if (state === null || reset !== null) {
    return { request: requestOf(session, message, { reason: reset }), next: { prior: message, writer: START_OF_WINDOW, writerCalls: [], writerCommands: [], priorShrank: false } };
  }
  const { growth, reason } = growthOf(state, message);
  return {
    request: requestOf(session, message, { growth, reason, tool: growth === null ? null : state.writer, calls: growth === null ? [] : state.writerCalls, commands: growth === null ? [] : state.writerCommands }),
    next: { prior: message, ...writerOf(records, { prior: state.prior, message }), priorShrank: reason === NOT_DERIVABLE.SHRANK },
  };
}

/**
 * The request's growth and its reason, given the thread's state.
 * @param state the thread's state before this request
 * @param message this request
 */
function growthOf(state: ThreadState, message: Message): { growth: number | null; reason: string | null; } {
  const delta = message.cacheRead - state.prior.cacheRead;
  if (delta < 0) return { growth: null, reason: NOT_DERIVABLE.SHRANK };
  if (state.priorShrank) return { growth: null, reason: NOT_DERIVABLE.REWRITTEN };
  return { growth: delta, reason: null };
}

/**
 * What caused the tokens that `message` is the first to be written at: the tool called by the request before it when only that tool's results came between, else a prompt.
 * @param records the transcript records
 * @param input the prior request and this one
 * @param input.prior the request before this one
 * @param input.message this request
 */
function writerOf(records: Rec[], { prior, message }: { prior: Message; message: Message; }): { writer: string; writerCalls: string[]; writerCommands: string[]; } {
  const clean = prior.tools.length > 0 && onlyToolResults(records, { from: prior.last, to: message.first, side: message.thread === "side" });
  return clean
    ? { writer: toolLabel(prior.tools), writerCalls: [...new Set(prior.tools)].sort(), writerCommands: prior.commands }
    : { writer: PROMPT, writerCalls: [], writerCommands: [] };
}

/**
 * Whether the records of one thread between two messages hold only tool results (a prompt, an order or a summary there means the window grew by more than a tool's result).
 * Kept beside its twin in `store.ts` because that one is private to it.
 * @param records the transcript records
 * @param input the window's two ends, and whose thread it is
 * @param input.from the position of the record that ends the earlier message
 * @param input.to the position of the record the later message starts at
 * @param input.side whether the thread is a subagent's
 */
function onlyToolResults(records: Rec[], { from, to, side }: { from: number; to: number; side: boolean; }) {
  return records.slice(from + 1, to).every(({ record }) => record?.type !== "user" || (record.isSidechain === true) !== side
    || (Array.isArray(record.message?.content) && record.message.content.some((block: { type?: string; }) => block?.type === "tool_result")));
}

/**
 * A marker resets the window of the thread it is written in: a subagent has a window of its own, so the parent's compaction does not reset it and its compaction does not reset the parent.
 * `span` is the records strictly between two messages of one thread.
 * @param records the transcript records
 * @param input the window's two ends, and whose thread it is
 * @param input.from the position of the record that ends the earlier message
 * @param input.to the position of the record the later message starts at
 * @param input.side whether the thread is a subagent's
 */
function breakBetween(records: Rec[], { from, to, side }: { from: number; to: number; side: boolean; }): string | null {
  for (const { record } of records.slice(from + 1, to)) {
    const found = (record?.isSidechain === true) === side ? windowBreak(record) : null;
    if (found !== null) return found;
  }
  return null;
}

/**
 * Whether the record replaces the window: a compaction summary, the harness's boundary marker, or the echo of a `/clear`
 * @param record the transcript record
 */
function windowBreak(record: any) {
  const compacted = record?.isCompactSummary === true || (record?.type === "system" && record.subtype === "compact_boundary");
  if (compacted) return NOT_DERIVABLE.AFTER_COMPACTION;
  const content = record?.message?.content;
  return record?.type === "user" && typeof content === "string" && content.includes("<command-name>/clear</command-name>") ? NOT_DERIVABLE.AFTER_CLEAR : null;
}

/**
 * One message per `message.id` (the API message is written once per content block), in order: its usage is the last block's, and its tools are every block's.
 * @param records the transcript records, in order
 */
export function messagesOf(records: Rec[]): Message[] {
  const byId: Map<string, Message> = new Map();
  for (const [position, { record, at }] of records.entries()) {
    const id = record?.type === "assistant" ? record.message?.id : null;
    if (id && record.message.usage) byId.set(id, messageWithRecord(byId.get(id), { record, at, position }));
  }
  return [...byId.values()];
}

function messageWithRecord(seen: Message | undefined, { record, at, position }: Pick<Rec, "record" | "at"> & { position: number; }): Message {
  return {
    id: record.message.id, first: seen?.first ?? position, last: position, thread: record.isSidechain === true ? "side" : "main",
    tools: [...(seen?.tools ?? []), ...toolNamesOf(record)], commands: [...(seen?.commands ?? []), ...bashCommandsOf(record)], cacheRead: tokensOf(record.message.usage).cacheRead, at,
  };
}

/**
 * The seat a transcript belongs to: the name in its first order, as the store reads it.
 * @param text the transcript's text
 */
export function sessionOfTranscript(text: string): string | null {
  const { records } = readRecords(text);
  const order = records.find(({ record }) => isWake(record) && sessionOf(record.message.content) !== null);
  return order ? sessionOf(order.record.message.content) : null;
}

export function parseArgs(argv: string[]): Query {
  const usage = "usage: growth --from=<ISO> --to=<ISO> [--root=<dir of transcripts>] [--sessions=<regex, default ^worker-[0-9]+$>] [--by-command]";
  const from = Date.parse(flagValue(argv, "from") ?? "");
  const to = Date.parse(flagValue(argv, "to") ?? "");
  if (Number.isNaN(from) || Number.isNaN(to) || from >= to) throw new Error(`${usage}\n--from and --to must be ISO times with from < to`);
  return { from, to, root: flagValue(argv, "root") ?? join(homedir(), ".claude", "projects"), sessions: flagValue(argv, "sessions") ?? "^worker-[0-9]+$" };
}

/**
 * The table's numbers: growth by tool and by session over the main-thread requests that HAVE a growth, and a count of each reason one does not. A request with no growth adds nothing
 * to any total and is counted apart, so a share is a share of what could be read, and `coverage` says how much that was.
 * @param requests the requests read, main thread and sidechains alike
 */
export function summarise(requests: Request[]) {
  const main = requests.filter((request) => request.thread === "main");
  const read = main.filter((request) => request.growth !== null);
  const tokens = read.reduce((sum, request) => sum + (request.growth ?? 0), 0);
  const bash = read.filter((request) => request.tool === "Bash");
  const bashTokens = bash.reduce((sum, request) => sum + (request.growth ?? 0), 0);
  return {
    requests: main.length, read: read.length, tokens, coverage: main.length === 0 ? 0 : read.length / main.length, notDerivable: reasonCountsOf(main),
    sidechainRequests: requests.length - main.length, byTool: rankBy(totalsBy(read, (request) => request.tool ?? ""), tokens),
    bashTokens, bashRequests: bash.length, byCommand: rankBy(totalsBy(bash, commandOf), bashTokens), bySession: rankBy(totalsBy(read, (request) => request.session), tokens),
  };
}

function reasonCountsOf(main: Request[]): Record<string, number> {
  const notDerivable: Record<string, number> = {};
  for (const request of main) if (request.reason !== null) notDerivable[request.reason] = (notDerivable[request.reason] ?? 0) + 1;
  return notDerivable;
}

function rankBy(totals: Map<string, { requests: number; tokens: number; }>, whole: number) {
  return [...totals].map(([name, total]) => ({ name, ...total, share: whole === 0 ? 0 : total.tokens / whole })).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
}

function totalsBy(requests: Request[], key: (request: Request) => string): Map<string, { requests: number; tokens: number; }> {
  const totals: Map<string, { requests: number; tokens: number; }> = new Map();
  for (const request of requests) {
    const total = totals.get(key(request)) ?? { requests: 0, tokens: 0 };
    totals.set(key(request), { requests: total.requests + 1, tokens: total.tokens + (request.growth ?? 0) });
  }
  return totals;
}

/**
 * For a request whose tool is Bash: its one command, or `(several commands)` when it ran different ones in parallel
 * @param request the request whose Bash calls ran the commands
 */
export function commandOf(request: Request): string {
  const names = new Set(request.commands.map(commandName));
  return names.size === 1 ? [...names][0] : names.size === 0 ? UNPARSED : SEVERAL_COMMANDS;
}

/**
 * The command a Bash call ran, as the by-command table names it: the first segment that is not setup, else the first setup command (a call of only `cd`), else `(unparsed)`.
 * `line` is the call's `command` input.
 */
export function commandName(line: string): string {
  let setup: string | null = null;
  for (const segment of segmentsOf(line)) {
    const name = commandOfSegment(segment);
    if (name === null || SETUP_COMMANDS.has(name)) setup ??= name;
    else return name;
  }
  return setup ?? UNPARSED;
}

/** The command `segment` runs, `UNPARSED` when it cannot be read, `null` when there are no words past its prefix. */
function commandOfSegment(segment: string[] | null): string | null {
  if (segment === null) return UNPARSED;
  const words = afterPrefix(segment);
  if (words.length === 0) return null;
  const name = nameOfSegment(words);
  return !COMMAND_NAME.test(name) || baseName(unquote(words[0])) === "" ? UNPARSED : name;
}

/**
 * The words past the leading assignments (`FOO=1 cmd`) and a subshell's opening `(`
 * @param words the segment's words
 */
function afterPrefix(words: string[]): string[] {
  const rest = [...words];
  while (rest.length > 0 && ENV_ASSIGNMENT.test(rest[0])) rest.shift();
  if (rest.length > 0) rest[0] = rest[0].replace(/^\(+/, "");
  return rest[0] === "" ? rest.slice(1) : rest;
}

/**
 * `node` has no subcommand: what it runs is its first argument, a flag (`node -e`, `node --test`) or a script (`node growth.ts`).
 * @param words the segment's words, its leading `VAR=value` assignments and `(` removed
 */
function nameOfSegment(words: string[]): string {
  const [name, ...args] = words.map(unquote);
  const command = baseName(name).replace(/\)+$/, "");
  const next = command === "node" ? args[0] : SUBCOMMAND_TOOLS.has(command) ? subcommandOf(args) : null;
  return next === null || next === undefined ? command : `${command} ${baseName(next)}`;
}

/**
 * The first argument that is not a flag, past the value of a flag that takes one
 * @param args the arguments of the command
 */
function subcommandOf(args: string[]): string | null {
  for (let at = 0; at < args.length; at += 1) {
    if (VALUE_FLAGS.has(args[at])) at += 1;
    else if (!args[at].startsWith("-")) return args[at];
  }
  return null;
}

/**
 * `reading` is the command's own inputs, printed so the table can be re-asked; `byCommand` adds the Bash split.
 * @param summary what `summarise` returned
 * @param reading the command's own inputs, and whether to split Bash by command
 * @param reading.from the start of the window
 * @param reading.to the end of the window
 * @param reading.root the directory of transcripts
 * @param reading.sessions the pattern the session's name must match
 * @param reading.transcripts how many transcripts were read
 * @param reading.byCommand whether the Bash row is split by command
 */
export function renderGrowth(summary: ReturnType<typeof summarise>, reading: { from: number; to: number; root: string; sessions: string; transcripts: number; byCommand?: true; }): string {
  const reasons = Object.entries(summary.notDerivable).map(([why, n]) => `${why} ${thousands(n)}`).join(", ") || "none";
  return [
    `# Worker context growth per request, by the tool before it`, "",
    `Window ${new Date(reading.from).toISOString()} to ${new Date(reading.to).toISOString()}; sessions matching \`${reading.sessions}\`; ${thousands(reading.transcripts)} transcripts under \`${reading.root}\`. Measured from each request's own usage.`, "",
    `${thousands(summary.requests)} main-thread requests; growth was derivable for ${thousands(summary.read)} (${pct(summary.coverage)}) and totals ${thousands(summary.tokens)} tokens. Not derivable: ${reasons}. Subagent (sidechain) requests, not counted: ${thousands(summary.sidechainRequests)}.`, "",
    "## By tool", "", ...tableOf(summary.byTool, "tool"), "",
    ...(reading.byCommand === true ? byCommandSection(summary) : []),
    `## By session (top ${TOP_SESSIONS} of ${summary.bySession.length})`, "", ...tableOf(summary.bySession.slice(0, TOP_SESSIONS), "session"), "",
  ].join("\n");
}

/**
 * `shareOf` is what the share column is a share of.
 * @param rows the rows to print
 * @param label the heading of the first column
 * @param shareOf what the share column is a share of
 */
function tableOf(rows: ReturnType<typeof summarise>["byTool"], label: string, shareOf: string = "share"): string[] {
  return [`| ${label} | requests | growth tokens | ${shareOf} | mean per request |`, "|---|---:|---:|---:|---:|",
    ...rows.map((row) => `| ${row.name} | ${thousands(row.requests)} | ${thousands(row.tokens)} | ${pct(row.share)} | ${thousands(Math.round(row.tokens / row.requests))} |`)];
}

/**
 * The Bash row of the table above, split by command: the first `TOP_COMMANDS`, the rest folded into one row so the printed rows still sum to the Bash line, and the sum check printed beside them.
 * @param summary what `summarise` returned
 */
function byCommandSection(summary: ReturnType<typeof summarise>): string[] {
  const { byCommand } = summary;
  const rows = [...byCommand.slice(0, TOP_COMMANDS), ...foldedRowsOf(byCommand.slice(TOP_COMMANDS))];
  return [
    "## Bash by command", "",
    "The `Bash` row above, split by the command's first word (`gh`, `git`, `pnpm` by their first subcommand, `node` by what it runs); a piped or chained line is its first command.", "",
    ...tableOf(rows, "command", "share of Bash"), "",
    sumCheckOf(rows, summary), "",
  ];
}

function foldedRowsOf(rest: ReturnType<typeof summarise>["byCommand"]) {
  return rest.length === 0 ? [] : [{
    name: `${OTHER_COMMANDS}: ${thousands(rest.length)}`, requests: rest.reduce((sum, row) => sum + row.requests, 0), tokens: rest.reduce((sum, row) => sum + row.tokens, 0),
    share: rest.reduce((sum, row) => sum + row.share, 0),
  }];
}

function sumCheckOf(rows: ReturnType<typeof summarise>["byCommand"], summary: ReturnType<typeof summarise>): string {
  const tokens = rows.reduce((sum, row) => sum + row.tokens, 0);
  const requests = rows.reduce((sum, row) => sum + row.requests, 0);
  const bashRow = summary.byTool.find((row) => row.name === "Bash");
  const agrees = tokens === summary.bashTokens && requests === summary.bashRequests && tokens === (bashRow?.tokens ?? 0) && requests === (bashRow?.requests ?? 0);
  return `Sum check: the rows above total ${thousands(requests)} requests and ${thousands(tokens)} tokens; the Bash row of the table by tool is ${thousands(bashRow?.requests ?? 0)} and ${thousands(bashRow?.tokens ?? 0)}: ${agrees ? "EQUAL" : "NOT EQUAL"}.`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
