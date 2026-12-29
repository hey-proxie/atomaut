import type { IncomingHttpHeaders } from "node:http";

import type { DoorLimits } from "./door.types.ts";

/** One request a stand-in got. */
export type Asked = { method: string; path: string; headers: IncomingHttpHeaders; body: Buffer; fields: URLSearchParams };

/** What a stand-in answers. */
export type StoreReply = { status?: number; text: string };

/** One line of the stand-in log store: when, and its words. */
export type StoredLine = { time: string; text: string };

/** What a test's door is made with: what its stores answer, its floor (null for none) and its limits. */
export type RigOptions = { logs?: (asked: Asked) => StoreReply | Promise<StoreReply>; metrics?: (asked: Asked) => StoreReply | Promise<StoreReply>; floor?: string | null; limits?: Partial<DoorLimits> };

/** A listening door, what reads it, what it logged, and what each stand-in was asked. */
export type Rig = {
  url: string;
  read: (path: string, parameters?: Record<string, string>) => Promise<{ status: number; body: Record<string, never> }>;
  said: string[];
  directory: string;
  logs: Asked[];
  metrics: Asked[];
  collector: Asked[];
};
