/**
 * The types of `inspector.ts`.
 */
import type { CpuProfile } from "../../../src/ticket-mode/loop-holds/loop-holds.types.ts";

/** A command posted to one thread, and what it answers. */
export type Post = (method: string, parameters?: object) => Promise<unknown>;

/** One thread of the inspected process. */
export type Target = Readonly<{ name: string; post: Post }>;

/** An open connection to a process's inspector: its main thread, then each worker. */
export type Inspection = Readonly<{ targets: readonly Target[]; disconnect: () => void }>;

/** The connection to the main thread, before the workers are attached. */
export type Connection = Readonly<{ inspection: Inspection; threads: Threads }>;

/** A message the inspector sends: a reply with an `id`, or an event with a `method`. */
export type Message = Readonly<{ id?: number; method?: string; result?: unknown; error?: { message: string }; params?: { sessionId?: string; message?: string; workerInfo?: { url: string; title: string } } }>;

/** What waits on a reply. */
export type Waiting = Readonly<{ done: (result: unknown) => void; fail: (error: Error) => void }>;

/** One thread's commands: posted, replied to, and failed when the connection ends. */
export type Asking = Readonly<{ post: Post; reply: (message: Message) => void; drop: () => void }>;

/** Sends one message's text to a thread. */
export type Send = (text: string) => void;

/** The commands of the main thread, and of each worker by its session. */
export type Threads = Readonly<{ main: Asking; workers: Map<string, Asking & { name: string }> }>;

/** The profile of one thread, and what is added to its own time (ms of this host's monotonic clock) to give this host's clock (ms since the epoch). */
export type ThreadProfile = Readonly<{ thread: string; epochOffsetMs: number; profile: CpuProfile }>;

/** What the inspector's list of targets says of one. */
export type Listed = Readonly<{ webSocketDebuggerUrl: string }>;

/** Whether an address found on the port is the one waited for. */
export type IsWanted = (address: string | null) => boolean;

/** What `Profiler.stop` answers. */
export type Stopped = Readonly<{ profile: CpuProfile }>;

/** What `Runtime.evaluate` answers. */
export type Evaluated = Readonly<{ result: { value?: unknown } }>;
