import type { IncomingMessage, ServerResponse } from "node:http";

import type { LoopReading } from "../instance-health/loop-delay.types.ts";

/** A function that reads this service's loop delay. */
export type LoopReader = () => LoopReading;

/** The handler of a test server, given the port it listens on. */
export type ListenHandler = (port: number) => (request: IncomingMessage, response: ServerResponse) => Promise<void>;
