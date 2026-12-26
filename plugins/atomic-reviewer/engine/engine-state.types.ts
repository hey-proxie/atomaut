import type { SeatLabelHead } from "../index.types.ts";
import type { Engine, Holds } from "./index.types.ts";

/** The reviewer a seat was last started with. */
export type SeatEngine = Readonly<{ head: string; engine: Engine; model: string }>;

/** `counted` is, by seat label, the head whose limit message already put its hold on. */
export type EngineState = Readonly<{ holds: Holds; seats: Readonly<Record<string, SeatEngine>>; counted: Readonly<Record<string, string>> }>;

/** Where the state is kept, and how a failure to read it is said. */
export type EngineFile = Readonly<{ stateDir: string; log: (line: string) => void }>;

/** The limit message an engine showed: when its hold ends (epoch ms), and for a message in a pane, whose seat it is. */
export type HoldLimit = { until: number; seat?: SeatLabelHead };
