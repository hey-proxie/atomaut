// @ts-check
/**
 * This file is pure: it reads no file, no clock and no `gh`.
 */
import type { FailureEvent } from "./failure-ledger.types.ts";

/** The failure-ledger class key, an event kind like `row-not-finishable`; NOT in `FAILURE_KINDS`, for the reason `CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND` (`failure-ledger.ts`) states. */
export const SAFETY_CHECK_DENIED = "safety-check-denied";

/** The sentence Claude Code's result opens with when its built-in safety check, and no person, denied a command. */
export const DENIAL_SENTENCE = "Permission for this command was denied by a built-in Claude Code safety check, not by the user.";

/** What the denied command looked like, as the brief's rules name them (`engineer.md`, "Removal commands the safety check cannot read"). */
export type DenialShape = "nested-shell-c" | "node-e-rm" | "variable-target" | "other";

/** One session's denials on one UTC day: `shape` is the FIRST denial's, `denials` how many there were. */
export type SafetyCheckDenialIncident = { cwdDir: string, session: string, day: string, shape: DenialShape, denials: number, ref: string };

const RM = /(?<![\w-])rm(?![\w-])/;
const SHELL_C = /(?<![\w-])(?:ba|z|da|k)?sh\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*c\b/;
const INTERPRETER_E = /(?<![\w-])(?:node(?:js)?|python3?)\s+(?:[^\s'"]+\s+)*?(?:-e|--eval|-p|--print|-c)\s/;
const SCRIPT_REMOVAL = /(?<![\w-])(?:rm|rmSync|rmdirSync|unlink|unlinkSync|rmtree)(?![\w-])/;

type Block = { type?: unknown, id?: unknown, tool_use_id?: unknown, input?: { command?: unknown }, content?: unknown };

const basename = (path: string): string => path.split("/").filter((part) => part !== "").pop() ?? "";

/**
 * THE INCIDENTS IN ONE TRANSCRIPT. WHAT COUNTS is a `tool_result` block whose content STARTS with {@link DENIAL_SENTENCE}: a line that merely QUOTES the sentence (an assistant text
 * block, a user message, a file read that holds it mid-content) is not a denial, and a search of the whole line for the phrase over-counts exactly there.
 *
 * ONE PER SESSION PER UTC DAY of the result's `timestamp`, however many denials; the key is the record's `cwd` directory name and `sessionId` (the transcript's `file`, as
 * `<project dir>/<session id>.jsonl`, stands in for a record that carries neither). The shape is read from the `tool_use` with the matching `tool_use_id`, the FIRST denial of the
 * day's, so a later denial of another shape does not make a second ref. `since` (ms) reports a session-day only when one of its denials is at or after it, so a day's count is the
 * window's, and the shape is still the day's first denial, whenever the window began: the ref is the same on every pass that sees the day.
 *
 * Claude Code's removal check is deliberate and not auto-allowed, so the engineer brief is the control, and this detector shows whether the brief is enough.
 * A removal that was approved leaves no denial in the transcript, so only denied removals are seen here.
 * @param given the transcript's text, its file path and the earliest time a denial may have
 * @param given.text the transcript's text, one JSON record per line
 * @param given.file the transcript's path, which names the session when a record does not
 * @param given.since the earliest time, in milliseconds, a session-day's latest denial must be at or after
 * @returns `null` for a transcript with a line that is not JSON (a lower bound must not look like a count, as `transcriptCounts` in `engineer-escalation.ts`); a transcript that does
 * not hold the sentence at all is `[]` without being parsed, since no denial can be in a file that never says it.
 */
export function safetyCheckDenials({ text, file = "", since = Number.NEGATIVE_INFINITY }: { text: string, file?: string, since?: number }): SafetyCheckDenialIncident[] | null {
  if (!text.includes(DENIAL_SENTENCE)) return [];
  const fileDir = basename(file.slice(0, Math.max(0, file.lastIndexOf("/"))));
  const fileSession = basename(file).replace(/\.jsonl$/, "");
  const days: DenialDays = new Map();
  const collect: DenialCollect = { commands: new Map(), fileDir, fileSession, days };
  for (const line of text.split("\n")) {
    if (!collectRecordLine(line, collect)) return null;
  }
  return [...days.values()].filter(({ latest }) => latest >= since).map(({ latest: _latest, ...incident }) => incident);
}

/**
 * @param line one line of the transcript, as text
 * @param collect the commands, the file's dir and session, and the days
 * @returns false when the line is not JSON, so the transcript cannot be read
 */
function collectRecordLine(line: string, collect: DenialCollect): boolean {
  if (line.trim() === "") return true;
  const parsed = parseRecord(line);
  if (parsed === null) return false;
  const content = parsed.record?.message?.content;
  if (!Array.isArray(content)) return true;
  for (const block of content as Block[]) {
    rememberCommand(block, collect.commands);
    collectDenial(block, parsed.record, collect);
  }
  return true;
}

function parseRecord(line: string) {
  try {
    return { record: JSON.parse(line) };
  } catch {
    return null;
  }
}

/** The days a transcript's denials are collected into: each day's incident and the latest denial's timestamp. */
type DenialDays = Map<string, SafetyCheckDenialIncident & { latest: number; }>;

/** What a transcript's denials are collected against: the commands its tool_use blocks named, the file's own dir and session, and the days seen so far. */
type DenialCollect = { commands: Map<string, string>; fileDir: string; fileSession: string; days: DenialDays; };

/**
 * A `tool_use` block's command, remembered by its id so a later `tool_result` can say what was denied.
 * @param block the block as the transcript's line holds it
 * @param commands the commands remembered by block id
 */
function rememberCommand(block: Block, commands: Map<string, string>): void {
  if (block?.type === "tool_use" && typeof block.id === "string" && typeof block.input?.command === "string") commands.set(block.id, block.input.command);
}

/**
 * One block's denial, collected into its session-day: the day's count and latest timestamp move when the day is seen, and a new day is opened with the denied command's shape.
 * @param block the block as the transcript's line holds it
 * @param record the line's parsed JSON
 * @param collect the commands, the file's dir and session, and the days
 */
function collectDenial(block: Block, record: any, collect: DenialCollect): void {
  const denied = denialKeyOf(block, record, collect);
  if (denied === null) return;
  const seen = collect.days.get(denied.key);
  if (seen !== undefined) {
    collect.days.set(denied.key, { ...seen, denials: seen.denials + 1, latest: Math.max(seen.latest, denied.at) });
    return;
  }
  const shape = denialShape(typeof block.tool_use_id === "string" ? collect.commands.get(block.tool_use_id) ?? null : null);
  collect.days.set(denied.key, { cwdDir: denied.cwdDir, session: denied.session, day: denied.day, shape, denials: 1, ref: `${denied.key} ${shape}`, latest: denied.at });
}

/**
 * A `tool_result` block that carries the denial sentence, as the day and session it was denied in: the record's own cwd and session when it names them, the file's when it does not.
 * @param block the block as the transcript's line holds it
 * @param record the line's parsed JSON
 * @param collect the file's dir and session
 * @returns the key and the pieces of it, with the denial's timestamp, or `null` when the block is not a denial
 */
function denialKeyOf(block: Block, record: any, collect: DenialCollect): { key: string; cwdDir: string; session: string; day: string; at: number; } | null {
  if (block?.type !== "tool_result") return null;
  if (!(resultText(block.content)?.startsWith(DENIAL_SENTENCE) ?? false)) return null;
  const at = Date.parse(String(record.timestamp));
  if (!Number.isFinite(at)) return null;
  const cwdDir = (typeof record.cwd === "string" ? basename(record.cwd) : "") || collect.fileDir || "unknown-dir";
  const session = (typeof record.sessionId === "string" ? record.sessionId : "") || collect.fileSession || "unknown-session";
  const day = new Date(at).toISOString().slice(0, 10);
  return { key: `${cwdDir}/${session}@${day}`, cwdDir, session, day, at };
}

/**
 * The text a `tool_result` carries: its string content, or the first text block of a list. `null` for anything else.
 * @param content the tool_result's content field
 */
function resultText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const first = content[0];
  return typeof first?.text === "string" ? first.text : null;
}

/**
 * The shell case comes first, even when its script runs `node -e`, because nested quoting is what the check cannot read. The shapes match `refuse-unreadable-command.ts`, which refuses the same ones.
 * A denial is never dropped for want of a shape, so anything that matches none is `other`.
 * @param command the denied command, or null when no tool_use named it
 * @returns the shape of the command
 */
export function denialShape(command: string | null): DenialShape {
  if (command === null) return "other";
  const shell = SHELL_C.exec(command);
  if (shell !== null) {
    const script = command.slice(shell.index + shell[0].length);
    if (RM.test(script) || /[$`]/.test(script)) return "nested-shell-c";
  }
  const interpreter = INTERPRETER_E.exec(command);
  if (interpreter !== null && SCRIPT_REMOVAL.test(command.slice(interpreter.index))) return "node-e-rm";
  if (hasVariableTarget(command)) return "variable-target";
  return "other";
}

/**
 * Whether some `rm` in `command` has an argument that is a `$VAR` or a glob: the target the check cannot resolve statically.
 * @param command the shell command to read
 */
function hasVariableTarget(command: string): boolean {
  return command.split(/\r?\n|[;|&]+/).some((segment) => {
    const at = segment.search(RM);
    return at >= 0 && /[$*]/.test(segment.slice(at + 2));
  });
}

/**
 * The ledger events: one per incident. `recordFailures` skips a (key, ref) already logged, so a session-day the daily pass sees twice is one line.
 * @param incidents the incidents to turn into events
 */
export function safetyCheckDenialEvents(incidents: SafetyCheckDenialIncident[]): FailureEvent[] {
  return incidents.map(({ ref }) => ({ classKey: SAFETY_CHECK_DENIED, ref }));
}

/** What the live read holds: the incidents, and how many transcripts it could not read (unknown, never counted as clean). */
export type SafetyCheckDenialReading = { incidents: SafetyCheckDenialIncident[], unreadable: number };

const FIRST_REFS = 3;

/**
 * What the daily pass prints. `null` is a read nobody could make (`unknown`, never 0); `unreadable` is how many transcripts were skipped inside a read that was made.
 * @param reading the read's incidents and unreadable count, or null when nobody could make the read
 */
export function safetyCheckDenialSummary(reading: SafetyCheckDenialReading | null | undefined): { count: number, denials: number, unreadable: number, first: string[] } | null {
  if (reading === null || reading === undefined) return null;
  const { incidents, unreadable } = reading;
  return { count: incidents.length, denials: incidents.reduce((sum, { denials }) => sum + denials, 0), unreadable, first: incidents.slice(0, FIRST_REFS).map(({ ref }) => ref) };
}
