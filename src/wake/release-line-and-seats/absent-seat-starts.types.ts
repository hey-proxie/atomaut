import type { readAgents } from "../../agents/herdr-agents.ts";
import type { PersistentEntry } from "../../project/project-roles.types.ts";
import type { startBudgetOf } from "../pull-request-spawn-orders.ts";
import type { CommandRunner } from "../index.types.ts";
import type { seatStartFlags } from "../../ticket-mode/liaison/seat-launch.ts";

/** The listing of herdr's panes that a start of the absent seats is read from. */
export type AgentListing = NonNullable<ReturnType<typeof readAgents>>;

/** The options a start of the absent persistent seats is made with, each one optional. */
export type AbsentSeatStartOptions = { run?: CommandRunner; env?: Record<string, string>; checkout?: string; sessionsPath?: string | URL; now?: () => number; };

/** The roster as it is read: its persistent seats, or the line that says it could not be read. */
export type RosterRead = { seats: PersistentEntry[]; } | { notChecked: string; };

/** The seats to start, with the listing they are absent from, and the runner, environment, checkout and clock the starts use. */
export type AbsentStartGiven = { seats: PersistentEntry[]; agents: AgentListing; run: CommandRunner; env: Record<string, string>; checkout: string; now: () => number; };

/** The seats to start one after another, with the start budget that spans them, and the runner, environment and checkout. */
export type EachAbsentGiven = { seats: PersistentEntry[]; starts: ReturnType<typeof startBudgetOf>; run: CommandRunner; env: Record<string, string>; checkout: string; };

/** Where a started seat gets its environment, and the project checkout its workspace opens in. */
export type SeatPlace = { env: Record<string, string>; checkout: string; };

/** A seat named by its roster name, and the runner its herdr commands go through. */
export type SeatNameRun = { run: CommandRunner; name: string; };

/** A seat's workspace and checkout, read back once its start is done, with the name and runner. */
export type StartedLineGiven = SeatNameRun & { workspace: string; checkout: string; };

/** The agent a seat is started with: its name, the brief it is started from, its launch flags, its pane, and its workspace. */
export type AgentStartGiven = { run: CommandRunner; name: string; brief: string; launch: Parameters<typeof seatStartFlags>[0]; paneId: string; workspace: string; };
