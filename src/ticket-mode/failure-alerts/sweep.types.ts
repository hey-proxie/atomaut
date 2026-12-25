import type { PoolContext } from "../pool/pool-context.ts";
import type { Alert } from "./grafana.types.ts";

/** The board a failure source writes its items and counts for: its settings, clock, call ledger and dependencies. */
export type Board = Pick<PoolContext, "settings" | "now" | "calls" | "deps">;

/** Where the alerts are read from, and the log store that says which of their units were removed. */
export type Stack = Readonly<{ grafana: string; tokenFile: string; logs: string | null }>;

/** One request the stand-in Grafana and metrics store received: its address, its authorization header and its body. */
export type StandInRequest = Readonly<{ url: string; authorization: string | undefined; body: Buffer }>;

/** The state of the stand-in Grafana and metrics store: the alerts it answers, its status, what it received and the rows it removed. */
export type StandInState = { alerts: Alert[]; status: number; requests: StandInRequest[]; removed: object[] };

/** A server the tests start, and close when they end. */
export type ClosableServer = { close: () => void };

/** The address a listening server reports: the port it got. */
export type ListeningAddress = { port: number };

/** The deps a test board carries, which the sweep does not read. */
export type BoardDependenciesHolder = { deps: object };
