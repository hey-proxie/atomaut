/** The files of the host that the fleet and the gate are read from. */
import { join } from "node:path";

import { completionPath } from "../../../lib/state-files/tick-completion.ts";
import { describeError } from "../../ledger/ledger.ts";
import type { HostFiles, HostFilesInput } from "./host-files.types.ts";

/**
 * The files `{{fleet.*}}` and `{{gate.*}}` read, named the way `watch.ts` names them for the watcher: the two files `fleet-watch` writes under the project's `runs/`,
 * and the tick's completion record beside the wake ledger. WITHOUT THEM those placeholders refuse ("this host named no fleet-watch state files"), which is the right
 * failure and, for a `Verify:` over a worker power-on, a procedure that never advances. `host-config.ts` is imported WHEN ASKED, as `reply-cli.ts` does:
 * it resolves the host at import, and a host that cannot name the record must cost `{{gate.*}}` and nothing else.
 * Returns no `gateRecordPath` when the host could not name one, said on `err`
 * @param options the project root and where messages about the files go
 * @param options.root the project's root directory
 * @param options.err the function that prints a line of trouble
 */
export async function hostFiles({ root, err }: HostFilesInput): Promise<HostFiles> {
  const fleet = { statePath: join(root, "runs", "fleet-watch-state.json"), capturesPath: join(root, "runs", "fleet-captures-state.json") };
  try {
    const { stateEntryPath } = await import("../../../host/host-config.ts");
    return { fleet, gateRecordPath: completionPath(stateEntryPath("wake-ledger")) };
  } catch (error) {
    err(`this host could not name the work-tick completion record, so {{gate.*}} will refuse: ${describeError(error)}`);
    return { fleet };
  }
}
