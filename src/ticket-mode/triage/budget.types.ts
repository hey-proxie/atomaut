/**
 * Types of `budget.ts`.
 */
import type { SessionReply } from "./triage.types.ts";

export type SessionAsk = (maxUsd: number) => Promise<SessionReply>;

export type Budget = Readonly<{ spend: (ask: SessionAsk) => Promise<SessionReply>; spent: () => number }>;
