import type { CodexLimits } from "../../../src/ticket-mode/review-limits/codex-limits.types.ts";
import type { ReviewerSettings, Seams } from "./port-context.types.ts";

/** The brief a start is given: when it is done, and the models that wrote the change. */
export type StartBrief = { doneWhen: null; authorModels: string[] };

/** What a test of the engine start gives its port: the limits read, the settings, the head, the time and more seams. */
export type EngineStartPortOptions = { limits: CodexLimits; settings?: ReviewerSettings; head?: string; now?: number; seams?: Seams };

/** One order the gate was given in a test: the session and, for a Claude or Codex start, its model and engine. */
export type Order = { session: string; model?: string; engine?: string; hidden?: string };

/** What a look at a seat's progress reports: `limited` when its engine has spent its usage limit. */
export type EngineLook = { limited?: true };

/** How a test runs a herdr command and gets its text back. */
export type HerdrRunAsync = (commandArguments: string[]) => Promise<string>;
