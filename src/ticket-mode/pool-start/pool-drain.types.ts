// @ts-check
import type { Drain, DrainRecord } from "../../install/update/update-drain.types.ts";

/** Where the pool reads and writes the drain record: the agent-org home's file by default, and a test's own. */
export type DrainStore = Readonly<{ read: () => Drain; write: (record: DrainRecord) => void }>;
