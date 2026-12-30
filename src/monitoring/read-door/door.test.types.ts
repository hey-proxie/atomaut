import type { IncomingHttpHeaders } from "node:http";

import type { DoorLimits } from "./door.types.ts";

/** One request a stand-in got. */
export type Asked = { method: string; path: string; headers: IncomingHttpHeaders; body: Buffer; fields: URLSearchParams };

/** What a stand-in answers. */
export type StoreReply = { status?: number; text: string };

/** What a stand-in store answers a request with. */
export type Reply = (asked: Asked) => StoreReply | Promise<StoreReply>;

/** A listening stand-in: its address, and what it was asked. */
export type StandIn = { url: string; asked: Asked[] };

/** One line of the stand-in log store: when, and its words. */
export type StoredLine = { time: string; text: string };

/** What a test's door is made with: what its stores answer, its floor (empty for none) its limits, and another address for its collector. */
export type RigOptions = { logs?: Reply; metrics?: Reply; floor?: string; limits?: Partial<DoorLimits>; write?: string };

/** The requests a test makes: each method on each path. */
export type Asking = { paths: readonly string[]; methods: readonly string[] };

/** One series of the stand-in figure store. */
export type StoredMetric = { metric: Record<string, string>; values: unknown[] };

/** What the door answered: its status, its body, and the parts of it the tests read. */
export type Answered = { status: number; body: AnswerBody; texts: string[]; examples: string[] };

/** The body of a door's answer, as far as the tests read it. */
export type AnswerBody = {
  error?: string;
  since?: number;
  step?: number;
  hidden?: number;
  cut?: string[];
  lines?: { time: string; host: string; unit: string; level: string; text: string }[];
  errors?: { example: string }[];
  failedUnits?: { unit: string }[];
  series?: { labels: Record<string, string>; points: [number, string][] }[];
};

/** A listening door, what reads it, what it logged, and what each stand-in was asked. */
export type Rig = {
  url: string;
  read: (path: string, parameters?: Record<string, string>) => Promise<Answered>;
  said: string[];
  directory: string;
  logs: Asked[];
  metrics: Asked[];
  collector: Asked[];
};

/** A row of one text. */
export type TextRow = { text: string };

/** Something that is waited for. */
export type Work = () => Promise<unknown>;
