import type { SpentWindow } from "../../../src/ticket-mode/review-limits/limit-rules.types.ts";
import type { Engine, Holds } from "./index.types.ts";

/** What the choice is made from. */
export type EngineFacts = Readonly<{ spent: readonly SpentWindow[]; holds: Holds; fallback: boolean; now: number }>;

/** The engine a review starts on, or the refusal that says why none does. */
export type EngineChoice = Readonly<{ engine: Engine }> | Readonly<{ refusal: string }>;

/** When Codex can review again (epoch ms), and what is spent until then. */
export type CodexSpent = { until: number; what: string };
