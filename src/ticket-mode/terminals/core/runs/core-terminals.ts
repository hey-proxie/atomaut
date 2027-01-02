/** The board's terminals on Herdr Core (HEY-698). Nothing in the board calls it yet. */
import type { Terminals } from "../../index.types.ts";
import { hcClient } from "../client/client.ts";
import { boardLabel } from "./ids.ts";
import type { Core, CoreHost, CoreWaits } from "./index.types.ts";
import { listRuns, occupantsOfRuns, panesOfRuns, sessionsOfRuns } from "./listings.ts";
import { runOperations } from "./operations.ts";
import { startOnCore } from "./start.ts";

const WAITS: CoreWaits = { gateMs: 30_000, takenMs: 10_000, lookMs: 100 };

/**
 * hc's implementation over one core. The board never starts hc: `ready` only asks whether it answers.
 * @param host the core's socket, and the board's folders and environment
 */
export function coreTerminals(host: CoreHost): Terminals {
  const core = coreOf(host);
  return {
    ready: async () => { await core.client.hello(); },
    ...runListings(core),
    paneOf: (workspace) => workspace,
    start: (order) => startOnCore(core, order),
    ...runOperations(core),
  };
}

const runListings = (core: Core): Pick<Terminals, "list" | "sessions" | "occupants" | "panes"> => ({
  list: (options) => listRuns(core, options),
  sessions: () => sessionsOfRuns(core),
  occupants: () => occupantsOfRuns(core),
  panes: () => panesOfRuns(core),
});

const coreOf = (host: CoreHost): Core => ({
  host,
  client: host.client ?? hcClient({ socket: host.socket }),
  board: boardLabel(host.stateFolder),
  waits: { ...WAITS, ...host.waits },
  now: host.now ?? Date.now,
});
