import type { ServiceName } from "../service.ts";

/** What the Mac's launchctl is made to do in a test: the services it has, which of them are loaded but not running, and which refuse to bootstrap. */
export type OldMacOptions = { names?: readonly ServiceName[]; exited?: readonly ServiceName[]; refuses?: readonly ServiceName[] };
