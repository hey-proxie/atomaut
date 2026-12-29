/** One block of a transcript message's content, as far as the trace reads it. */
export type ContentBlock = { type?: string; name?: string; input?: { command?: unknown; file_path?: unknown; notebook_path?: unknown; }; };

/** The message a transcript record carries. */
export type TranscriptMessage = { id?: string; model?: string; usage?: unknown; content?: string | ContentBlock[]; };

/** One line of a Claude Code transcript or a Codex rollout, as far as the trace reads it. */
export type TranscriptRecord = {
  type?: string; subtype?: string; timestamp?: string; isSidechain?: boolean; isCompactSummary?: boolean; perTurnEffort?: unknown; effort?: unknown;
  message?: TranscriptMessage; payload?: { usage?: unknown; response_id?: string; };
};

/** A record of an assistant message that carries its usage: what a turn is built from. */
export type MessageRecord = TranscriptRecord & { message: TranscriptMessage & { id: string; }; };
