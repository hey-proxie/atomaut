/** The readers that check the text's facts, over the files of the host the command runs on. */
import { join } from "node:path";

import { completionPath } from "../../../lib/state-files/tick-completion.ts";
import { describeError } from "../../ledger/ledger.ts";
import { trackerRepository } from "../../ledger/state.ts";
import { createGhReaders } from "../../placeholders/gh-readers.ts";
import type { CommandDependencies, FleetStatePaths, HostFiles, HostFilesInput, HostPathInput } from "../reply-cli.types.ts";
import { commandSite } from "./command-site.ts";

/**
 * Where the tick writes its completion record, resolved the way `watch.ts` does (`stateEntryPath("wake-ledger")`). IMPORTED WHEN ASKED, not at the top:
 * `host-config.ts` resolves the checkout at import, and this command is a leaf that loads outside a configured host (`state.ts`), so a host that cannot answer
 * must cost `{{gate.*}}` and nothing else.
 * @param options the home directory and the environment the path is resolved from
 * @param options.home the home directory
 * @param options.env the environment variables
 */
export async function hostWakeLedgerPath({ home, env }: HostPathInput): Promise<string> {
  const { stateEntryPath } = await import("../../../host/host-config.ts");
  return stateEntryPath("wake-ledger", { home, env });
}

/**
 * The readers over the host `dependencies` describe. A ticket-only host has no project, so it names no tracker repository, fleet files or tick, and the placeholders that read them refuse by name.
 * @param dependencies the command's dependencies
 */
export async function commandReaders(dependencies: CommandDependencies) {
  const { env, home, now, wakeLedgerPath, gh, systemctl, err } = dependencies;
  const { root, ticketOnly: hasNoProject } = commandSite(dependencies);
  const files = hasNoProject ? {} : await hostFiles({ root, wakeLedger: () => wakeLedgerPath({ home, env }), err });
  return createGhReaders({ gh, systemctl, repo: hasNoProject ? undefined : trackerRepository(root), ...files, now });
}

/**
 * The files `{{fleet.*}}` and `{{gate.*}}` read, named the way `watch.ts`'s `hostReaders` names them for the watcher: the two files `fleet-watch` writes under the
 * project's `runs/`, and the tick's completion record beside the wake ledger. Without them those placeholders refuse ("this host named no fleet-watch state files").
 * Returns no `gateRecordPath` when the host could not name one, said on `err`
 * @param options the project root, the wake ledger path resolver and the error writer
 * @param options.root the project root
 * @param options.wakeLedger resolves the wake ledger path
 * @param options.err the function that writes an error line
 */
async function hostFiles({ root, wakeLedger, err }: HostFilesInput): Promise<HostFiles> {
  const fleet: FleetStatePaths = { statePath: join(root, "runs", "fleet-watch-state.json"), capturesPath: join(root, "runs", "fleet-captures-state.json") };
  try {
    return { fleet, gateRecordPath: completionPath(await wakeLedger()) };
  } catch (error) {
    err(`chairman:reply: this host could not name the work-tick completion record, so {{gate.*}} will refuse: ${describeError(error)}`);
    return { fleet };
  }
}
