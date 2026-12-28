import type { TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import type { ToolVerdictOptions } from "./tool-verdicts.types.ts";

/** A call of an `mcp__` tool: the tool as it was named, the name it is judged under, its input, and the options of the run. */
export type McpToolCall = Readonly<{ toolName: string; name: string; input: Record<string, unknown>; options: ToolVerdictOptions }>;

/** A filing call of a new-ticket run, as the run's writer call: the tool as it was called, its name, and its input. */
export type WriterFilingCall = Readonly<{ called: string; name: string; input: Record<string, unknown> }>;

/** A creation the new-ticket run makes: the tool as it was called, its input, the tickets it created, and the tracker's filing contract. */
export type CreationFilingCall = Readonly<{ called: string; input: Record<string, unknown>; created: readonly string[]; writing: TrackerWriting }>;

/** An attachment the new-ticket run makes: the tool as it was called, its input, the tickets it may attach to, and the tracker's filing contract. */
export type AttachmentFilingCall = Readonly<{ called: string; input: Record<string, unknown>; known: readonly string[]; writing: TrackerWriting }>;

/** A tool's input, whose ticket may sit in an `id` the renamed tool's object holds. */
export type IdHolder = { id?: unknown };
