import type { GithubKind } from "../github-reads/github-events.types.ts";
import type { Tokens, ToolRead, TraceEvent } from "../store.ts";
import type { Built, Context, Phase, Repeat, Resolved, Run, Span, Spend, Wait, WaitSource } from "./index.types.ts";

/** The inputs of the waterfall of one row. */
export type WaterfallInput = { events: TraceEvent[]; now: number; };

/** The inputs of the phases of one row. */
export type PhasesInput = { ctx: Context; built: (Built & { phase: string; })[]; runs: Resolved[]; span: Span | null; held: { working: Span[]; sources: WaitSource[]; }; };

/** The spend of a set of turns, with the spend of each session. */
export type SpendWithSessions = Spend & { bySession: Record<string, Spend>; };

/** The inputs of one phase. */
export type PhaseOfOptions = { runs: Run[]; exclusive: number; turns: TraceEvent[]; repeats: Repeat[]; };

/** A test row's record options. */
export type RecordOptions = { extra?: object; subject?: { pr: number } };
/** A test review's options. */
export type ReviewOptions = { headSha: string };
/** A test check run's options. */
export type RunOptions = { started: string; completed: string; headSha: string };
/** A test turn's options. */
export type TurnOptions = { end: string; costUsd: number|null; extra?: object };
/** A test wake's options. */
export type WakeOptions = { causeKey: string; extra?: object };

/** The waterfall as a test reads it. */
export type PhaseOfInput = { start: number | null; end: number | null; open?: boolean; whole?: { wallClockMs: number; workingMs: number; waits: Wait[]; unexplainedMs: number; }; phases: Phase[]; between?: Phase; spend?: Spend&{ bySession: Record<string,Spend>; }; repeats?: Repeat[]; rows?: number[]; };

/** The events a test builds a phase from. */
export type BuildEvents = { id: string; kind: "turn"|"wake"|"compaction"|"gh_call"|"deferral"|GithubKind; source: "transcript"|"wake-ledger"|"github"|"gh-ledger"|"deferral-log"; at: number; session: string; row: number|null; pr: number|null; repo: string|null; cause: string|null; causeKey: string|null; wakeId: string|null; model?: string; tokens?: Tokens; costUsd?: number; toolRead?: ToolRead|"none"; transcript?: string; wallClockMs?: number; deliveryLagMs?: number; bytes?: number; sidechain?: boolean; harness?: "codex"; rows?: number[]; prs?: number[]; touchedRows?: number[]; touchedPrs?: number[]; actor?: string; seq?: number; claimant?: string; name?: string; state?: string; status?: string; headSha?: string; mergeSha?: string; startedAt?: number; completedAt?: number; how?: "delivered"|"gone"; outcome?: "merged"|"unmerged"; account?: string; resource?: string; cost?: number; exit?: number; command?: string; workspace?: string; script?: string; sessionId?: string; keyedBy?: "session"|"time"|"none"; unkeyed?: "script"|"no-turn"; }[];

/** The events a test runs the waterfall over. */
export type RecordedEvents = { actor: string; repo: null; cause: null; causeKey: null; wakeId: null; id: string; kind: TraceEvent["kind"]; source: string; session: string; at: number; row: number|null; pr: number; }[];
