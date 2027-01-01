// @ts-check
import type { BoardLogLine, BoardLogRead } from "../../ticket-mode/board-log/board-log.types.ts";
import type { LogKind } from "../../ticket-mode/board-log/board-log-kinds.ts";
import { isLogKind, LOG_KINDS } from "../../ticket-mode/board-log/board-log-kinds.ts";
import { readBoardLog } from "../board/board-reads.ts";
import { CONCISE_BYTES, detailText, fitLines, oneLine } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { readTool } from "../read-tools/read-tool.ts";
import type { ReadDependencies } from "../read-tools/read-tool.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema, optionalText, timeArgument, timeSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { LogWindow, TimeWords } from "./log-tools.types.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** The most characters of one log line the concise answer shows: one line holds a whole message of several (HEY-413), so it takes more than a short sentence. */
const LINE_CHARS = 600;

/** What an empty `fill` read adds: the board says a fill reason only when it changes, so a reason held for over the window has no line in it. */
const FILL_SAID_ONCE = "the board says a fill reason only when it changes (saidWhyIdle): board_status's Holding line says the reason now";

const clockOf = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;
const clock: TimeWords = (at) => (at === null ? "no time" : clockOf(at));
const datedClock: TimeWords = (at) => (at === null ? "no time" : `${new Date(at).toISOString().slice(5, 10)} ${clockOf(at)}`);

/**
 * One log line as the concise answer says it: its time in `timeWords`, unit and text, cut to {@link LINE_CHARS}. PURE.
 * @param line the log line to say
 * @param timeWords how the line's time is said
 */
const lineWords = (line: BoardLogLine, timeWords: TimeWords): string => `${timeWords(line.at)} [${line.unit}] ${oneLine(line.text, LINE_CHARS)}`;

const LOG_LINES: TrimmableList = { path: ["lines"], drop: "front", get: () => "board_log with a later since, or with a kind" };

/**
 * The log tool, over `dependencies`. It reads the board's own journal, so this server reads nothing of the host. It is read only, and a run never reaches it: the hook refuses this server's tools and the route.
 * @param dependencies the board and clock the tool reads with
 */
export function logTools(dependencies: ReadDependencies): Tool[] {
  return [
    readTool(dependencies, { name: "board_log", title: "Board log", inputSchema: objectSchema({ since: timeSchema("only lines after this; 1h when not given, and at most 7 days back"),
      kind: { type: "string", enum: [...LOG_KINDS], description: "only lines of this kind: fill (why the board starts nothing), watchdog, reviewer, start (a run started), error, triage (the board's own judging of held findings, HEY-675) or operator (what the operator run routed, did and refused, A11-555, and what a person typed into a run's pane, HEY-5); every line when not given" },
      detail: DETAIL_SCHEMA }),
    description: "The board's own log lines, the instance's and the watchdog's, newest last: why fill starts nothing, the watchdog's restarts, reviewers, run starts and errors, as the user journal holds them, without ssh or journalctl. "
      + "Concise by default; detail: true answers the lines as JSON." }, boardLog),
  ];
}

/**
 * `board_log(since?, kind?, detail?)`: the board's own log lines since `since` (an hour when not given), of `kind` when named, newest last.
 * @param dependencies the board and clock the read uses
 * @param commandArguments the arguments the caller sent
 */
async function boardLog(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const now = dependencies.now();
  const since = timeArgument(commandArguments, "since", now) ?? now - HOUR_MS;
  const kind = kindArgument(commandArguments);
  const read = await readBoardLog(dependencies.board, since, kind);
  if (isDetailWanted(commandArguments)) return { text: detailText({ since: new Date(since).toISOString(), kind: kind ?? null, ...read }, [LOG_LINES], "board_log without detail: true") };
  return { text: conciseLog(read, kind, { since, now }) };
}

/**
 * `commandArguments.kind` as a log kind, or undefined when not given. THROWS a sentence naming the kinds for anything else. PURE.
 * @param commandArguments the arguments the caller sent
 */
function kindArgument(commandArguments: Arguments): LogKind | undefined {
  const kind = optionalText(commandArguments, "kind");
  if (kind === undefined || isLogKind(kind)) return kind;
  throw new Error(`kind must be one of ${LOG_KINDS.join(", ")}`);
}

/**
 * The concise answer: the head, then the lines newest last within 2 KB, the oldest dropped first; an empty `fill` read says why it may be empty. PURE.
 * @param read the lines read from the board, with what was cut
 * @param kind the kind of line asked for, when one was named
 * @param options the window that was read
 * @param options.since the start of the window, in milliseconds
 * @param options.now the current time, in milliseconds
 */
export function conciseLog(read: BoardLogRead, kind: LogKind | undefined, options: LogWindow): string {
  const { since, now } = options;
  const head = headline(read, kind, since);
  if (read.lines.length === 0) return `${head}${kind === "fill" ? `: ${FILL_SAID_ONCE}` : ""}.`;
  const timeWords = now - since > DAY_MS ? datedClock : clock;
  return fitLines(`${head}:`, read.lines.map((line) => lineWords(line, timeWords)), { limit: CONCISE_BYTES, fromEnd: true });
}

/**
 * The head line: how many lines of what since when, and what was read; with what has no time and where the read stopped short, when either is so. PURE.
 * @param read the lines read from the board, with what was cut
 * @param kind the kind of line asked for, when one was named
 * @param since the start of the window, in milliseconds
 */
function headline(read: BoardLogRead, kind: LogKind | undefined, since: number): string {
  const what = kind === undefined ? "" : ` ${kind}`;
  const sinceWords = `${new Date(since).toISOString().slice(0, 16)}Z`;
  const notes = [
    ...(read.unknownTimes === 0 ? [] : [`${read.unknownTimes} ${read.unknownTimes === 1 ? "has" : "have"} no time (the instance's log file carries none), so since is not applied to them`]),
    ...(read.cut === null ? [] : [`the read stopped at the newest ${read.cut.limit} lines${read.cut.reachesBackTo === null ? "" : `, reaching back to ${datedClock(read.cut.reachesBackTo)}`}: a later since reads a window it covers`]),
  ];
  const count = read.lines.length;
  const head = count === 0 ? `No${what} line since ${sinceWords} (${read.source})` : `${count}${what} line${count === 1 ? "" : "s"} since ${sinceWords} (${read.source}), newest last`;
  return [head, ...notes].join("; ");
}
