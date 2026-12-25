import type { CommandRunner } from "./index.types.ts";

export type SeatOrder = { prompt: string; resume?: boolean; };

export type QueueDelivery = (queuePath: string, run: CommandRunner) => { sent: string[]; };
