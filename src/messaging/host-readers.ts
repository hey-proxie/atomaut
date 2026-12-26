/**
 * The readers the incident sources read the host through, for a real host: systemd for the units, and the fleet and drift files beside the checkout. A test that injects its own GitHub reader gets none of these.
 */
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { FAILURE_LEDGER_FILE } from "../failures/failure-ledger.ts";
import { readUnitsDeclaration, stateEntryPath } from "../host/host-config.ts";
import { completionPath } from "../lib/state-files/tick-completion.ts";
import { settingsRootOf } from "../lib/state-files/settings-root.ts";
import { GH_TIMEOUT_MS } from "./replies/gh-reader.ts";
import { describeError } from "./ledger/ledger.ts";
import { createReaders } from "./sources/readers.ts";
import { defaultLedgerPath, trackerRepository } from "./ledger/state.ts";
import type { LineSink } from "./chats.types.ts";
import type { HostReadersNeed } from "./host-readers.types.ts";

const execFileAsync = promisify(execFile);

/** `fleet-watch`'s own default state path (`packages/control/src/fleet-watch.mjs`'s `DEFAULT_STATE_PATH`), relative to the checkout its unit runs in: the one this unit runs in. */
const FLEET_WATCH_STATE = join("runs", "fleet-watch-state.json");

/** Where `fleet-watch` mirrors control's hourly drift record (`FLEET_DRIFT_MIRROR_PATH` there, A11-205), beside its state file. */
const FLEET_DRIFT_MIRROR = join("runs", "fleet-drift-mirror.json");

/**
 * The reads the incident sources run on, for a real host. An INJECTED `github` is a test's, and these reach systemd and files a test
 * must not touch, so there are none for it unless the test brings its own. The completion path is not imported from `wake.ts`, which reads the project
 * declaration at import, and a watcher that cannot import is the outage these readers exist to see.
 * @param need what the readers are built from
 * @param need.root the checkout being watched
 * @param need.home the home whose ledger is written
 * @param need.err says a line
 * @param need.github the GitHub reader, if one is injected
 */
export function hostReaders({ root, home, err: sayLine, github }: HostReadersNeed): ReturnType<typeof createReaders> {
  return createReaders({
    github, repo: trackerRepository(root), stateDir: dirname(defaultLedgerPath(home)), fleetStatePath: join(root, FLEET_WATCH_STATE), fleetDriftPath: join(root, FLEET_DRIFT_MIRROR),
    unit: workTickUnit(root, sayLine), systemctl: runSystemctl,
    completionPath: completionPath(stateEntryPath("wake-ledger")),
    failureLedgerPath: stateEntryPath(FAILURE_LEDGER_FILE),
  });
}

/**
 * `systemctl <argv>`: only ever `--user show`, which `createReaders` builds and nothing else reaches.
 * @param argv the arguments for `systemctl`
 */
async function runSystemctl(argv: string[]): Promise<string> {
  const { stdout } = await execFileAsync("systemctl", argv, { timeout: GH_TIMEOUT_MS, encoding: "utf8" });
  return stdout;
}

/**
 * The work-tick unit's name, or undefined after saying why not.
 * @param root the checkout being watched
 * @param sayLine says a line
 */
function workTickUnit(root: string, sayLine: LineSink): string | undefined {
  try {
    return `${readUnitsDeclaration(settingsRootOf(root)).prefix}work-tick.service`;
  } catch (error) {
    sayLine(`messaging:watch: the work-tick unit's name is unknown, so incident:gate-crash cannot ask: ${describeError(error)}`);
    return undefined;
  }
}
