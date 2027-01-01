/** Types of `capture.test.ts`: the made-up world a capture runs in. */
import type { CaptureDependencies } from "./case.types.ts";

export type WorldAsk = { readAt?: string; isRun?: boolean };

export type World = { state: string; ticketDirectory: string; dependencies: CaptureDependencies; calls: string[] };
