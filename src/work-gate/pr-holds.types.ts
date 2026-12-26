import type { readAgents } from "../agents/herdr-agents.ts";
import type { readJsonObject } from "../claim-stall/stall-causes-and-claim-readings.ts";
import type { LineSink } from "./index.types.ts";

/** The inputs of `holdHolderOrdersNow`, one field each; `prs` is null when the pull-request read was refused. */
export type HoldHolderOptions = { prs: any[] | null; now?: number; stateDir?: string; agents?: typeof readAgents; log?: LineSink };

/** The options of `holdHolderOrdersNow` with every field present. */
export type HoldHolderTick = Required<HoldHolderOptions>;

/** The inputs of one judged tick once a hold is known: `prs` is present, and `path` is the memory file with what it held before. */
export type HeldHolders = Omit<Required<HoldHolderOptions>, "prs"> & { prs: NonNullable<HoldHolderOptions["prs"]>; path: string; before: ReturnType<typeof readJsonObject> };
