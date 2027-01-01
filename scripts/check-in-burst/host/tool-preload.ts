/**
 * Loaded into a tool's process with `NODE_OPTIONS=--import=` (HEY-660): when each of its requests to the board was made, answered and read, the process's own longest loop delay and its processor time,
 * written to `BURST_CALL_FILE` as it ends. A request is kept as its route alone: never its headers, which carry the board's key, nor its query or body.
 * A tool's command is a launcher and the program it starts, both with this loaded, so only a process that asked the board writes.
 */
import { subscribe } from "node:diagnostics_channel";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";

import type { RequestTimes } from "./parts.types.ts";
import type { Noted, Told } from "./tool-preload.types.ts";

const NS_PER_MS = 1_000_000;
const US_PER_MS = 1000;

const requests = new Map<object, RequestTimes>();
const delay = monitorEventLoopDelay({ resolution: 10 });

const file = process.env.BURST_CALL_FILE ?? "";
if (file !== "") record();

function record(): void {
  delay.enable();
  subscribe("undici:request:create", (message) => created(message as Told));
  on("headers", (kept, { response }) => ({ ...kept, headersAt: now(), status: response?.statusCode }));
  on("trailers", (kept) => ({ ...kept, endedAt: now() }));
  on("error", (kept) => ({ ...kept, endedAt: now() }));
  process.on("exit", () => written());
}

function created({ request }: Told): void {
  requests.set(request, { route: request.path.split("?", 1)[0], createdAt: now() });
}

/** Notes with `note` what the channel `name` says of a request. */
function on(name: string, note: Noted): void {
  subscribe(`undici:request:${name}`, (message) => noted(message as Told, note));
}

/** Keeps what `note` makes of the request that is `told` of. */
function noted(told: Told, note: Noted): void {
  const kept = requests.get(told.request);
  if (kept !== undefined) requests.set(told.request, note(kept, told));
}

function now(): number {
  return performance.timeOrigin + performance.now();
}

function written(): void {
  if (requests.size === 0) return;
  const { user, system } = process.cpuUsage();
  const times = { startedAt: performance.timeOrigin, loopDelayMs: delay.max / NS_PER_MS, cpuMs: (user + system) / US_PER_MS, requests: requests.values().toArray() };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(times));
}
