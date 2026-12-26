import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";

/** What the board got from the pane of the run's agent: herdr's refusal, or the text it returned and the dialog the board read in it (null when it shows none it knows). */
export type PaneRead =
  | { read: "failed"; why: string }
  | { read: "shown"; pane: string; prompt: PanePrompt | null };

/** The prompt a pane shows to decline a safety question. */
export type SafetyPrompt = Extract<PanePrompt, { kind: "safety" }>;

/** The given prompt and place of declining a safety prompt. */
export type DeclineSafetyGiven = { place: RunPlace; prompt: PanePrompt; holdMessage?: boolean };

/** The declined ticket context of sending the decline message. */
export type DeclineMessageGiven = { ctx: PoolContext; entry: Entry; place: RunPlace; declined: NonNullable<Entry["declined"]> };

/** The place and the agent status seen when a decline is told again. */
export type RetellGiven = { place: RunPlace; seen: string };
