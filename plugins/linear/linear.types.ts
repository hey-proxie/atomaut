import type { ServiceCall } from "../../src/plugins/manifest/dependencies.types.ts";
import type { PickScope } from "../../src/ticket-mode/settings/index.types.ts";
import type { Fetch } from "./index.types.ts";

/** The settings of the calls a row of the board makes: the person's key, the fetch they go through, and how long each may take. */
export type RowCallsOptions = Readonly<{ key: string; request: Fetch; cutMs?: number }>;

/** The settings of a Linear source: the key, the transport, the board's outside client and the rest the source reads and writes with. */
export type LinearSourceOptions = { key: string; fetch?: Fetch; outside?: ServiceCall; pick?: PickScope; stateDir?: string; log?: (line: string) => void; now?: () => number; ticketLabel?: string };
