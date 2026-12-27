import type { readAgents } from "../../agents/herdr-agents.ts";
import type { HoldStore } from "./reboot-hold.types.ts";
import type { HostMode } from "../../host/host-config.ts";

/** What the reboot has to know of its host: the prefix its unit names carry, whether it runs an org of standing sessions, and whether it serves tickets. */
export type RebootHost = Readonly<{ prefix: string; mode: HostMode; servesTickets: boolean }>;
export type DrainDependencies = { run: (argv: string[]) => string; agents: () => ReturnType<typeof readAgents>; now: () => number; sleep: (ms: number) => Promise<void>;
  ticketHolds: (ignoreSeats: readonly string[]) => string[]; hold: HoldStore; ignoreSeats?: string[]; ignoreUnits?: string[] };
/** Why the board's starts the reboot held are still held, when they are. */
export type StillStopped = Readonly<{ host?: RebootHost; holdReleaseError?: string }>;

/** An action that may throw; the caller says why it failed. */
export type Act = () => unknown;
/** The clear readings so far, and the instant the drain bound ends. */
export type PollState = { deadline: number; clear: number };
/** One reading of the poll: done with what still held (empty: drained), or the clear count to carry to the next reading. */
export type PollStep = { done: true; held: string[] } | { done: false; clear: number };
