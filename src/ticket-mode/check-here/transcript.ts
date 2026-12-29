/** The Bash calls of a run as Claude Code's own transcript records them (HEY-580): the board takes what a command printed from there, not from the run's word. PURE. */
// @ts-check
import { isRecord } from "../../lib/values/is-record.ts";
import type { BashCall, FullOutput, ReadBlock, TextResult, TranscriptEntry } from "./check-here.types.ts";

/** What a result's text says when the command printed nothing: it is not output. */
const NO_OUTPUT = "(Bash completed with no output)";

/** The line Claude Code adds after a command that left the run's folder. */
const CWD_RESET = /^Shell cwd was reset to .*$/;

/** The first line of the text of a command that ended with another code than 0. */
const EXIT_LINE = /^(?:Error: )?Exit code (\d+)\n?/;
/** The text of a command that Claude Code ended for running over its time: its exit code is not the command's own. */
const TIMED_OUT = /^Error: Exit code \d+\nCommand timed out after /;

/**
 * The Bash calls of a transcript's `text`, in the order they were made.
 * @param text the transcript, one JSON entry a line
 * @param fullOutput reads the file a large output was kept in
 */
export function bashCallsOf(text: string, fullOutput: FullOutput): BashCall[] {
  const calls = new Map<unknown, BashCall>();
  for (const line of text.split("\n")) readLine(calls, line, fullOutput);
  return calls.values().toArray();
}

/**
 * The files a transcript's `text` says large outputs were kept in.
 * @param text the transcript, one JSON entry a line
 */
export function keptOutputsOf(text: string): string[] {
  return text.split("\n").flatMap((line) => keptOutputOf(entryOf(line)?.toolUseResult));
}

/** The file the output of a `result` was kept in, none for a result held whole. */
function keptOutputOf(result: unknown): string[] {
  return isRecord(result) && typeof result.persistedOutputPath === "string" ? [result.persistedOutputPath] : [];
}

/** Put what one `line` of a transcript says into `calls`, by the id of each tool use; `fullOutput` reads a large output. */
function readLine(calls: Map<unknown, BashCall>, line: string, fullOutput: FullOutput): void {
  const entry = entryOf(line);
  if (entry === null) return;
  for (const block of blocksOf(entry)) readBlock(calls, { entry, block, fullOutput });
}

/** The `line` of a transcript parsed, or null for one that is not an entry: a transcript being written ends in part of a line. */
function entryOf(line: string): TranscriptEntry | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The blocks of the message of an `entry`, none for an entry of another shape or of a subagent. */
function blocksOf(entry: TranscriptEntry): TranscriptEntry[] {
  const { message, isSidechain: isSubagents } = entry;
  if (isSubagents === true || !isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord);
}

/** Put one `block` of an `entry` into `calls`: a new call, or the result of one, whose large output `fullOutput` reads. */
function readBlock(calls: Map<unknown, BashCall>, { entry, block, fullOutput }: ReadBlock): void {
  const made = callOf(entry, block);
  if (made !== null) calls.set(block.id, made);
  const call = block.type === "tool_result" ? calls.get(block.tool_use_id) : undefined;
  if (call !== undefined) calls.set(block.tool_use_id, answeredCall(call, { entry, block, fullOutput }));
}

/** The call a `tool_use` `block` of Bash in `entry` makes, unanswered until its result is read; null for any other block. */
function callOf(entry: TranscriptEntry, block: TranscriptEntry): BashCall | null {
  const command = bashCommandOf(block);
  return command === null ? null : { command: command.trim(), at: Date.parse(String(entry.timestamp)), output: "", refused: "has no result" };
}

/** The command of a Bash tool use `block`, or null. */
function bashCommandOf(block: TranscriptEntry): string | null {
  const { input } = block;
  const isBash = block.type === "tool_use" && block.name === "Bash";
  return isBash && isRecord(input) && typeof input.command === "string" ? input.command : null;
}

/** `call` with what the entry of its result, `given`, says. */
function answeredCall(call: BashCall, given: ReadBlock): BashCall {
  return { command: call.command, at: call.at, ms: Date.parse(String(given.entry.timestamp)) - call.at, ...answerOf(given) };
}

/** What a result `entry` and its `block` say: the output, the exit code, or why the command did not run. `fullOutput` reads a large output. */
function answerOf({ entry, block, fullOutput }: ReadBlock): Pick<BashCall, "output" | "exit" | "refused"> {
  const result = entry.toolUseResult;
  if (!isRecord(result)) return textAnswerOf({ text: typeof result === "string" ? result : textOf(block.content), isError: block.is_error });
  const unfinished = unfinishedOf(result);
  return unfinished === null ? { output: printedOf(streamsOf(result, fullOutput)) } : { output: "", refused: unfinished };
}

/** Why the command of a structured `result` did not run to its end, or null when it did. */
function unfinishedOf(result: TranscriptEntry): string | null {
  if (result.interrupted === true) return "was interrupted";
  return typeof result.backgroundTaskId === "string" ? "was moved to the background and had not ended" : null;
}

/** What a result given as text says (`result`): a command with an exit code ran, and another error is a refusal. */
function textAnswerOf(result: TextResult): Pick<BashCall, "output" | "exit" | "refused"> {
  const { text } = result;
  if (TIMED_OUT.test(text)) return { output: "", refused: "ran out of its time before it ended" };
  const exit = EXIT_LINE.exec(text);
  if (exit !== null) return { output: printedOf(text.slice(exit[0].length)), exit: Number(exit[1]) };
  return result.isError === true ? { output: "", refused: `was refused: ${text.replace(/^Error: /, "").split("\n", 1)[0]}` } : { output: printedOf(text) };
}

/** The text of a result's `content`, which is a text or blocks of text. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.filter(isRecord).map((block) => String(block.text ?? "")).join("\n") : "";
}

/** The output a structured `result` holds: the whole of it, read by `fullOutput` from its own file, when it was too large for the transcript. */
function streamsOf(result: TranscriptEntry, fullOutput: FullOutput): string {
  const { stdout, stderr, persistedOutputPath } = result;
  const whole = typeof persistedOutputPath === "string" ? fullOutput(persistedOutputPath) : null;
  return [whole ?? stdout, stderr].filter((stream) => typeof stream === "string" && stream !== "").join("\n");
}

/** `text` without the lines Claude Code adds, and without trailing space. */
function printedOf(text: string): string {
  return text.split("\n").filter((line) => !CWD_RESET.test(line) && line !== NO_OUTPUT).join("\n").trimEnd();
}
