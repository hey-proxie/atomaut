import type { Turn } from "../outcomes/index.types.ts";
import type { Span, StopFiring } from "./skill-cost.types.ts";
import type { TranscriptEvent } from "./transcript-events.types.ts";

/** A span while its session is walked. */
export type OpenSpan = Pick<Span, "skill" | "nth" | "before" | "isNested"> & {
  from: number;
  to: number;
  /** The tokens of skill text loaded in it so far. */
  instructions: number;
  /** The tokens of this skill's text an earlier call left in the conversation. */
  held: number;
  /** Whether an edit or a test run has been made in it. */
  isFixing: boolean;
  /** For a nested skill, the span it was called inside. */
  host?: OpenSpan;
};

/** A turn with the span it was made in, and what that span held then. */
export type Placed = { turn: Turn; span: OpenSpan | undefined; instructions: number; isFixing: boolean; compactions: number };

/** A call of a tool, as the walk takes it. */
export type ToolEvent = Extract<TranscriptEvent, { kind: "tool" }>;

/** A Stop firing whose next turn has not come yet, with the new input's estimated tokens so far. */
export type Waiting = { stop: StopFiring; after: Turn; input: number };
