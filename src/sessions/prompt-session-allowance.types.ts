import type { Stance } from "../prompt-session/stance-declaration.types.ts";

/** One case of the allowance tests: the seat, its status and stance, and the allowance and transcript a case gives it. */
export type Case = {
  label: string; status?: string; live?: boolean; stance?: Stance; dir?: string;
  allowance?: (label: string) => string | null;
  /** What herdr answers to `agent get`. */
  got?: string;
};
/** What a quiet run came to: its exit code, and what it wrote on stderr. */
export type QuietRun = { code: number; stderr: string; };
/** A body run quietly, which returns its exit code. */
export type ExitCodeBody = () => number;
/** Takes what a stream would have written. */
export type ChunkSink = (chunk: string) => void;
/** Puts a stream's own write back. */
export type Unmute = () => void;
