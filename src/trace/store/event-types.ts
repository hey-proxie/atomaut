/**
 * The shape of a store event, and the small types that the readers and writers of the store share.
 */
import type { GithubKind } from "../github-reads/github-events.types.ts";
import type { ToolCall, ToolRead, WakeOutcome } from "./index.types.ts";
import type { Tokens } from "../pricing/tokens.ts";

/**
 * `costUsd` was checked only against Claude Code's own `cost_usd` on one Haiku and one Sonnet 5.5 request (exact to 7 places); the Fable 5.1, Opus 5.5, Opus 5 and Sonnet 5 rows are the published rates, not checked.
 * `toolMs` is the stretch no turn's span holds, which is why it is a field of its own.
 */
export type TraceEvent = {
  id: string; kind: "turn" | "wake" | "compaction" | "gh_call" | "deferral" | GithubKind; source: "transcript" | "wake-ledger" | "github" | "gh-ledger" | "deferral-log"; at: number; session: string; row: number | null;
  pr: number | null; repo: string | null; cause: string | null; causeKey: string | null; wakeId: string | null; model?: string; tokens?: Tokens;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the stored JSON lines on disk hold costUsd as null and as an absent key (a line written before the field), so both forms stay in the type
  costUsd?: number | null; toolRead?: ToolRead | null; toolCall?: ToolCall | null; transcript?: string; wallClockMs?: number | null; toolMs?: number | null; deliveryLagMs?: number | null; bytes?: number; sidechain?: boolean; harness?: "codex";
  rows?: number[]; prs?: number[]; touchedRows?: number[]; touchedPrs?: number[];
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the stored JSON lines on disk hold actor as null and as an absent key, so both forms stay in the type
  actor?: string | null; seq?: number; claimant?: string; name?: string;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the stored JSON lines on disk hold state as null and as an absent key, so both forms stay in the type
  state?: string | null; status?: string;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the stored JSON lines on disk hold headSha as null, for a review whose commit GitHub no longer has, and as an absent key
  headSha?: string | null; mergeSha?: string; startedAt?: number;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the stored JSON lines on disk hold completedAt as null and as an absent key, so both forms stay in the type
  completedAt?: number | null; how?: "delivered" | "gone"; outcome?: "merged" | "unmerged" | WakeOutcome | null; runId?: string | null; repoWrite?: boolean; ghCommands?: number; account?: string; resource?: string; cost?: number | null; exit?: number; command?: string; workspace?: string;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the stored JSON lines on disk hold keyedBy as null and as an absent key, so both forms stay in the type
  script?: string; sessionId?: string; keyedBy?: "session" | "time" | null; unkeyed?: "script" | "no-turn";
  /** a turn's reasoning effort as Claude Code wrote it on the transcript record; ABSENT when the record carried none, which is not `low` (agent-org#469) */
  effort?: string;
  /** a compaction whose summary call has no readable usage (`costUsd` is then null, never 0); ABSENT on a measured one, and on one stored before the reader, which says nothing */
  unmeasured?: typeof NO_USAGE_RECORD;
};

export const NO_USAGE_RECORD = "no-usage-record";

