import type { UNROUTED_WAIT_SIGNAL, WaitKind } from "./detect.ts";
import type { FiringWait } from "./detect.types.ts";

/**
 * One kind's record: the generation of its ticket, the ids of the cases its ticket's text or comments name, and in `told` those the closed tickets of earlier generations named, which this generation's ticket never names
 * again, however long it waits to be asked for (HEY-8). `told` is empty or absent for a first generation, and absent in a file written before it was kept.
 * The writer's request is keyed by kind and generation, so a kind whose ticket was closed is filed again as the next generation.
 */
export type KindRecord = Readonly<{ generation: number; reported: readonly string[]; told?: readonly string[] }>;

/**
 * The file's three parts: `seen` is when the sweep first saw each case that the board records no start for, `kinds` is for each kind of wait its ticket's generation and the cases already reported to it, so one case is told once, and `firing` is the signal's last reading, which `GET /api/unrouted-waits` serves and the board's pool bar and health page show.
 */
export type WaitsState = Readonly<{ seen: Readonly<Record<string, number>>; kinds: Readonly<Partial<Record<WaitKind, KindRecord>>>; firing: readonly FiringWait[] }>;

/** The parts of a state file as they are read, each not yet known to have its shape: `seen` and `kinds` are objects and `firing` a list. */
export type WaitsStateParts = Record<"seen" | "kinds", Record<string, unknown>> & { firing: unknown[] };

/** What `GET /api/unrouted-waits` answers: the signal's name, its limit in minutes, and each wait that has lasted past it, longest first. */
export type UnroutedWaitsView = Readonly<{ signal: typeof UNROUTED_WAIT_SIGNAL; limitMinutes: number; firing: readonly FiringWait[] }>;
