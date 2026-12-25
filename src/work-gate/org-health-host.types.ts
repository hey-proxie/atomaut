import type { DeclaredAccount } from "../gh/gh-identity.types.ts";
import type { diskHeadroom } from "../host/disk-headroom.ts";
import type { AgentListing, GhRun, LineSink } from "./index.types.ts";

/** The options of `diskHeadroomTick`: the disk read and the log, both defaulted. */
export type DiskHeadroomOptions = { read?: typeof diskHeadroom; log?: LineSink; };

/** The inputs of `reportDiskHeadroom`, by name. */
export type DiskHeadroomReport = { read: typeof diskHeadroom; log: LineSink; };

/** The incident order that tells `ceo` a resource on a filesystem is low. */
export type DiskHeadroomOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The options of `deadMansSwitch`, by name. */
export type DeadMansSwitchOptions = {
  orders: unknown[]; drain: boolean; performed?: number; openRows: any[] | null; agents?: AgentListing[] | null; log?: LineSink;
};

/** The inputs of `cannotAskReport`, by name: the `gh` runner and the account the gate is routed to. */
export type CannotAskInput = { run: GhRun; identity: DeclaredAccount; };
