import type { CanaryState } from "./canary-state.types.ts";

/** Whether the flag is on, off, or unknown because the canary state it is read from cannot be read. */
export type FlagReading = "on" | "off" | "unknown";

/** What the limit tick reads and writes, each defaulted to the production read. A test gives its own herdr, home, state directory and flag state. */
export type LimitTickDependencies = { now?: number; run?: (arguments_: string[]) => string; home?: string; dir?: string; state?: CanaryState; say?: (line: string) => void; };

/** Says why a seat is not to be prompted, or gives `null` when it may be. */
export type SeatRefusalCheck = (label: string) => string | null;

/** The reads and the clock a session's allowance is worked out from, each defaulted to production. */
export type SessionAllowanceOptions = { run?: (arguments_: string[]) => string; home?: string; now?: number; session?: string; };

/** Whether a session can answer a prompt now: `limited` until its reset, `clear`, or `unknown` when it could not be asked. */
export type SessionAllowance = { state: "limited"; until: number; text: string; } | { state: "clear"; } | { state: "unknown"; why: string; };

/** The allowance message a session last said, with the time its reset comes. */
export type AllowanceSaid = { text: string; until: number; };

/** What an assistant session last said, with the time it said it. */
export type AssistantSaid = { text: string; at: number; };

/** The options of the gate's pause for a tick: the state directory, the canary state and the account. */
export type PausedNowOptions = { dir?: string; state?: CanaryState; account?: string; };

/** What `herdr agent get` says of a session, as far as its allowance reads it. */
export type ListedSession = { agent?: string; agent_session?: { value?: unknown } };
