import type { Turn } from "../outcomes/index.types.ts";
import type { TranscriptRecord } from "../outcomes/jsonl-records.types.ts";
import type { StopFiring } from "./skill-cost.types.ts";

/** A block of a message's content, as far as the measure reads it. */
export type Block = { type?: string; id?: string; name?: string; text?: string; input?: Record<string, unknown> };

/** A transcript record, with what the measure reads beyond what every reader does. */
export type EventRecord = TranscriptRecord & {
  origin?: { kind?: string };
  sourceToolUseID?: string;
  attachment?: { type?: string; commandMode?: string; prompt?: unknown; origin?: { kind?: string } };
  toolUseResult?: { file?: { filePath?: string; content?: string } };
  hookInfos?: { command?: string; durationMs?: number }[];
  hookErrors?: unknown[];
  hookAdditionalContext?: unknown[];
  preventedContinuation?: boolean;
};

/** One thing a transcript says happened. */
export type TranscriptEvent =
  | { kind: "turn"; id: string }
  | { kind: "tool"; id: string; name: string; input: Record<string, unknown>; at: number }
  | { kind: "prompt"; tokens: number }
  | { kind: "notice"; tokens: number }
  | { kind: "skillText"; callId: string; tokens: number }
  | { kind: "skillFile"; tokens: number }
  | { kind: "compaction" }
  | ({ kind: "stop" } & Pick<StopFiring, "isSentBack" | "hooks">);

/** A transcript's events and its turns by message id, or why it could not be read. */
export type Events = { turns: Map<string, Turn>; events: TranscriptEvent[] } | { unreadable: string };
