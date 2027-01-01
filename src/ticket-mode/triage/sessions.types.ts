/**
 * Types of `sessions.ts` and `probe.ts`.
 */
import type { Seams, SessionReply } from "./triage.types.ts";

export type Sessions = Pick<Seams, "judge" | "group" | "probe">;

/** One refused tool call, as `claude` lists it. */
export type Denial = Readonly<{ tool_input?: { file_path?: unknown } }>;

/** Asks a judging session started in the run's folder. */
export type ProbeAsk = (prompt: string) => Promise<SessionReply>;
