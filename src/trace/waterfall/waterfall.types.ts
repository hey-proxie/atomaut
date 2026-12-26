import type { ToolRead, Tokens, TraceEvent } from "../store.ts";
import type { Built, Context, Repeat, Resolved, Run, Span, Spend, WaitSource, Wait, Phase } from "./index.types.ts";

/** The inputs of the waterfall of one row. */
export type WaterfallInput = { events: TraceEvent[]; now: number; };

/** The inputs of the phases of one row. */
export type PhasesInput = { ctx: Context; built: (Built & { phase: string; })[]; runs: Resolved[]; span: Span | null; held: { working: Span[]; sources: WaitSource[]; }; };

/** The spend of a set of turns, with the spend of each session. */
export type SpendWithSessions = Spend & { bySession: Record<string, Spend>; };

/** The inputs of one phase. */
export type PhaseOfOptions = { runs: Run[]; exclusive: number; turns: TraceEvent[]; repeats: Repeat[]; };

/** A test row's record options. */
export type RecordOptions = { extra?: {}; subject?: { pr: number } };
/** A test review's options. */
export type ReviewOptions = { headSha: string };
/** A test check run's options. */
export type RunOptions = { started: string; completed: string; headSha: string };
/** A test turn's options. */
export type TurnOptions = { end: string; costUsd: number|null; extra?: {} };
/** A test wake's options. */
export type WakeOptions = { causeKey: string; extra?: {} };

/** The waterfall as a test reads it. */
export type PhaseOfInput = { start: number | null; end: number | null; open?: boolean; whole?: { wallClockMs: number; workingMs: number; waits: Wait[]; unexplainedMs: number; }; phases: any; between?: Phase; spend?: Spend&{ bySession: Record<string,Spend>; }; repeats?: Repeat[]; rows?: number[]; };

/** The events a test builds a phase from. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the test builds these to match the stored events, which hold these fields as null and as an absent key, so both stay in the type
export type BuildEvents = { id: string; kind: "turn"|"wake"|"compaction"|"gh_call"|"deferral"|import("../github-reads/github-events.types.ts").GithubKind; source: "transcript"|"wake-ledger"|"github"|"gh-ledger"|"deferral-log"; at: number; session: string; row: number|null; pr: number|null; repo: string|null; cause: string|null; causeKey: string|null; wakeId: string|null; model?: string; tokens?: Tokens; costUsd?: number|null; toolRead?: ToolRead|null; transcript?: string; wallClockMs?: number|null; deliveryLagMs?: number|null; bytes?: number; sidechain?: boolean; harness?: "codex"; rows?: number[]; prs?: number[]; touchedRows?: number[]; touchedPrs?: number[]; actor?: string|null; seq?: number; claimant?: string; name?: string; state?: string|null; status?: string; headSha?: string; mergeSha?: string; startedAt?: number; completedAt?: number|null; how?: "delivered"|"gone"; outcome?: "merged"|"unmerged"; account?: string; resource?: string; cost?: number|null; exit?: number; command?: string; workspace?: string; script?: string; sessionId?: string; keyedBy?: "session"|"time"|null; unkeyed?: "script"|"no-turn"; }[];

/** The events a test runs the waterfall over. */
export type RecordedEvents = { actor: string; repo: null; cause: null; causeKey: null; wakeId: null; id: string; kind: any; source: string; session: string; at: number; row: number|null; pr: number; }[];
