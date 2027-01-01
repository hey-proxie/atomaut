/**
 * One transcript as the events the measure reads: its turns, the tools it called, the prompts it was given, the skill text loaded and the Stop hooks' firings, in the order they were written.
 * A skill or tool call made inside a script is written as a record of its own with no usage, so it is an event and never a turn.
 */
import type { Turn } from "../outcomes/index.types.ts";
import { isMostlyUnreadable, scanRecords } from "../outcomes/jsonl-records.ts";
import { UNKNOWN_MODEL } from "../outcomes/round-tokens.ts";
import { tokensOf } from "../outcomes/tokens.ts";
import type { Block, EventRecord, Events, TranscriptEvent } from "./transcript-events.types.ts";

/** Roughly what a token of English and code is in characters: skill text has no usage figure of its own. */
const CHARS_PER_TOKEN = 4;
const SKILL_FILE = /\/skills\/[^/]+\/.+\.md$/;

/** Reads a transcript's records one by one into turns and events. */
class EventReader {
  readonly turns = new Map<string, Turn>();
  readonly events: TranscriptEvent[] = [];
  readonly #calls = new Set<string>();

  take(record: EventRecord | null): void {
    if (record?.type === "assistant") this.#assistant(record);
    else if (record?.type === "user") this.events.push(...userEvents(record));
    else if (record?.type === "attachment") this.events.push(...queuedEvents(record));
    else if (record?.subtype === "compact_boundary") this.events.push({ kind: "compaction" });
    else if (record?.subtype === "stop_hook_summary") this.events.push(stopEvent(record));
  }

  #assistant(record: EventRecord): void {
    this.#turn(turnOf(record));
    const called = blocksOf(record.message?.content).filter(({ type }) => type === "tool_use");
    for (const block of called) this.#call(block, Date.parse(record.timestamp ?? ""));
  }

  #turn(turn: Turn | null): void {
    if (turn === null) return;
    if (!this.turns.has(turn.id)) this.events.push({ kind: "turn", id: turn.id });
    this.turns.set(turn.id, turn);
  }

  #call(block: Block, at: number): void {
    const { id = "", name = "", input = {} } = block;
    if (this.#calls.has(id)) return;
    this.#calls.add(id);
    this.events.push({ kind: "tool", id, name, input, at });
  }
}

/**
 * @param text one session's transcript
 * @param file its path, for the reason it cannot be read
 */
export function eventsOf(text: string, file: string): Events {
  const reader = new EventReader();
  const scanned = scanRecords(text, ({ record }) => { reader.take(record as EventRecord | null); });
  if (isMostlyUnreadable(scanned)) return { unreadable: `${scanned.skipped.length} of the ${scanned.lines} lines of ${file} are not JSON` };
  return { turns: reader.turns, events: reader.events };
}

/** The turn a record holds, from its `message` and `timestamp`: one API message is written once per content block, so the last record wins. A `<synthetic>` message is no turn. */
function turnOf({ message, timestamp = "" }: EventRecord): Turn | null {
  if (message?.id === undefined || message.usage === undefined || message.model === "<synthetic>") return null;
  const { id, model = UNKNOWN_MODEL, usage } = message;
  return { id, at: Date.parse(timestamp), model, tokens: tokensOf(usage) };
}

/** The blocks of a message's `content`, none for text. */
const blocksOf = (content: unknown): Block[] => (Array.isArray(content) ? content as Block[] : []);

/** The text of a message's `content`. */
const textOf = (content: unknown): string => (typeof content === "string" ? content : blocksOf(content).map(({ text = "" }) => text).join(""));

/** Roughly how many tokens `text` is. */
const tokensIn = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);

/** What a user `record` says happened: a prompt, loaded skill text, new input that is no prompt, or a skill's file read. */
function userEvents(record: EventRecord): TranscriptEvent[] {
  const tokens = tokensIn(textOf(record.message?.content));
  if (record.origin?.kind === "human") return [{ kind: "prompt", tokens }];
  if (record.isMeta === true && record.sourceToolUseID !== undefined) return [{ kind: "skillText", callId: record.sourceToolUseID, tokens }];
  return isNotice(record) ? [{ kind: "notice", tokens }] : skillFileEvents(record);
}

/** What was queued while the run was busy, as its `attachment` record holds it: a person's or the board's prompt, or a notice. */
function queuedEvents({ attachment }: EventRecord): TranscriptEvent[] {
  if (attachment?.type !== "queued_command") return [];
  const kind = attachment.commandMode === "prompt" && attachment.origin?.kind === "human" ? "prompt" : "notice";
  return [{ kind, tokens: tokensIn(textOf(attachment.prompt)) }];
}

/** New input that no person or board typed, such as a background task's notice, told by `isMeta` and `message`: it ends no span, but the context it adds is not the Stop hook's. */
const isNotice = ({ isMeta, message }: EventRecord): boolean =>
  isMeta !== true && (typeof message?.content === "string" || blocksOf(message?.content).some(({ type }) => type !== "tool_result"));

/** A skill's reference file that `record`, a tool's result, holds. */
function skillFileEvents(record: EventRecord): TranscriptEvent[] {
  const { filePath = "", content = "" } = record.toolUseResult?.file ?? {};
  return SKILL_FILE.test(filePath) ? [{ kind: "skillFile", tokens: tokensIn(content) }] : [];
}

/** A Stop firing's record, by its `hookInfos`, `hookErrors`, `hookAdditionalContext` and `preventedContinuation`: it said nothing unless a hook refused the stop, added context or stopped the run from going on. */
function stopEvent({ hookInfos = [], hookErrors = [], hookAdditionalContext = [], preventedContinuation }: EventRecord): TranscriptEvent {
  const isSentBack = hookErrors.length > 0 || hookAdditionalContext.length > 0 || preventedContinuation === true;
  const hooks = hookInfos.filter(({ durationMs }) => durationMs !== undefined).map(({ command = "", durationMs = 0 }) => ({ name: hookName(command), ms: durationMs }));
  return { kind: "stop", isSentBack, hooks };
}

/** The board's own hook by what it runs, since its `command` holds a path per ticket; any other by its command. */
const hookName = (command: string): string => (command.includes("ticket:hook") ? "ticket:hook stop" : command);
