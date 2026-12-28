/**
 * The shape of a store event, and the small types that the readers and writers of the store share.
 */
import type { Tokens } from "../../ticket-mode/outcomes/index.types.ts";
import type { GithubKind } from "../github-reads/github-events.types.ts";
import type { ToolCall, ToolRead, WakeOutcome } from "./index.types.ts";

/**
 * `costUsd` was checked only against Claude Code's own `cost_usd` on one Haiku and one Sonnet 5.5 request (exact to 7 places); the Fable 5.1, Opus 5.5, Opus 5 and Sonnet 5 rows are the published rates, not checked.
 * `toolMs` is the stretch no turn's span holds, which is why it is a field of its own.
 * A field left out was not recorded, or is empty: `stored-form.ts` says how a line's `null` reads. The names stand where that is not the same: `toolMs` and `toolCall` `"none"` are a turn that followed no tool call, `toolRead` `"none"` one that followed no read
 * (left out: recorded before the field, or not timed), `keyedBy` `"none"` a `gh` call keyed to no row, and `outcome` `"untold"` a wake asked and not told (left out: not settled yet).
 */
export type TraceEvent = {
  id: string; kind: "turn" | "wake" | "compaction" | "gh_call" | "deferral" | GithubKind; source: "transcript" | "wake-ledger" | "github" | "gh-ledger" | "deferral-log"; at: number; session: string; row: number | null;
  pr: number | null; repo: string | null; cause: string | null; causeKey: string | null; wakeId: string | null; model?: string; tokens?: Tokens;
  costUsd?: number; toolRead?: ToolRead | "none"; toolCall?: ToolCall | "none"; transcript?: string; wallClockMs?: number; toolMs?: number | "none"; deliveryLagMs?: number; bytes?: number; sidechain?: boolean; harness?: "codex";
  rows?: number[]; prs?: number[]; touchedRows?: number[]; touchedPrs?: number[];
  actor?: string; seq?: number; claimant?: string; name?: string;
  state?: string; status?: string;
  headSha?: string; mergeSha?: string; startedAt?: number;
  completedAt?: number; how?: "delivered" | "gone"; outcome?: "merged" | "unmerged" | WakeOutcome | "untold"; runId?: string; repoWrite?: boolean; ghCommands?: number; account?: string; resource?: string; cost?: number; exit?: number; command?: string; workspace?: string;
  script?: string; sessionId?: string; keyedBy?: "session" | "time" | "none"; unkeyed?: "script" | "no-turn";
  /** a turn's reasoning effort as Claude Code wrote it on the transcript record; ABSENT when the record carried none, which is not `low` (agent-org#469) */
  effort?: string;
  /** a compaction whose summary call has no readable usage (`costUsd` is then left out, never 0); ABSENT on a measured one, and on one stored before the reader, which says nothing */
  unmeasured?: typeof NO_USAGE_RECORD;
};

export const NO_USAGE_RECORD = "no-usage-record";

