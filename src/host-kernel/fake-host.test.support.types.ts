import type * as herdrAgentsModule from "../agents/herdr-agents.ts";
import type { RebootHost } from "../host-kernel-program.ts";
import type { TicketReads } from "../install/ticket-drain.types.ts";
import type { RebootRecord } from "./reboot-record.types.ts";

/** The fake clock: the time now, and a way to move it forward. */
export type HostClock = { t: number; advance: (ms: number) => void };

/** The fake stored reboot record: what it holds now, every write made to it, and the write itself. */
export type HostStored = { record: RebootRecord | null; writes: (RebootRecord | null)[]; write: (record: RebootRecord | null) => void };

/** The rig a fake host is built on: the calls it has made, its clock, its stored record and the holds it has set. */
export type HostRig = { calls: string[][]; clock: HostClock; stored: HostStored; holds: string[] };

/** The overrides a test gives `host` to shape the fake host it builds. */
export type HostOptions = {
    running?: string; boot?: string[]; agents?: ReturnType<typeof herdrAgentsModule.readAgents> | (() => ReturnType<typeof herdrAgentsModule.readAgents>);
    jobs?: string; record?: RebootRecord; failReboot?: boolean; failStop?: boolean; unreadableRecord?: boolean; ignoreSeats?: string[];
    facts?: RebootHost | (() => RebootHost); tickets?: TicketReads; failHold?: boolean;
};
