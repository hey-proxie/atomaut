import type { ChildProcess } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Ports } from "./render.types.ts";

/** A stand-in store: the lines it took, those of the posts it refused, how many lines each post held, and whether it refuses now. */
export type StandInStore = { ports: Ports; stored: Set<string>; refused: Set<string>; postSizes: number[]; isRefusing: boolean };

/** The receiving collector: its files and data folder, and the ports of its door for another host. */
export type Receiver = { directory: string; receive: Ports };

/** A running collector's process. */
export type RunningCollector = ChildProcess;

/** The other host's collector: its process, whose input is its lines. */
export type OtherHost = ChildProcess;

/** What a restart is tried in: the store, the receiving collector's files, the other host and the collector that runs. */
export type World = { store: StandInStore; receiver: Receiver; other: OtherHost; collector: RunningCollector };

/** What a stand-in server does with each request, once its body is whole. */
export type Serving = (incoming: IncomingMessage, body: Buffer, answer: ServerResponse) => void;

/** The sinks of a rendered `vector.yaml`, as far as the test takes them: the shipped `logs` sink. */
export type ShippedSinks = { sinks: { logs: object } };

/** One line a sender posts and the store takes. */
export type PostedLine = { message: string };

/** The collector that runs after a restart, and the lines that must all be stored. */
export type Restarted = { collector: RunningCollector; lines: string[] };
