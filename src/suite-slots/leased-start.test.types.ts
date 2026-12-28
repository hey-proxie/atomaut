import type { Granted, LeasedStart } from "./leased-start.types.ts";

/** What a case changes of a run on a made-up host. */
export type HostChanges = Partial<LeasedStart> & Readonly<{ isSocket?: boolean; env?: NodeJS.ProcessEnv; granted?: Granted }>;
