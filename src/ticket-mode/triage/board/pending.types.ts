/** Types of `pending.ts`. */
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { TriageSettings } from "../../settings/index.types.ts";
import type { Now } from "./act.types.ts";

export type Counted = Readonly<{ filed: number; queued: number }>;

export type LeftAsk = Now & Readonly<{ settings: TriageSettings; now: number; queue: Queue; room: number | null }>;
