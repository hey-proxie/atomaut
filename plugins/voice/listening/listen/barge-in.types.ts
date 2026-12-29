import type { LogSink } from "../../index.types.ts";
import type { Lane } from "../../queue/lane.ts";
import type { ListenerPorts } from "../listen.types.ts";
import type { Vad } from "../vad.ts";

/** What the barge-in is made of: the ports, the detector, the lane the cuts run in and the log. */
export type BargeInParts = Readonly<{ ports: ListenerPorts; vad: Vad; cuts: Lane; log: LogSink }>;
