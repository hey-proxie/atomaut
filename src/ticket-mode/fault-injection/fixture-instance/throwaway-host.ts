// @ts-check
/** module: the throwaway host file and folders a fixture instance reads its settings from */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HOST_FILE_ENV } from "../../jobserver/ticket-state-directory.ts";
import { readTicketSettings } from "../../settings/host-file-reading.ts";
import { captureHost } from "../../ui-server/capture.ts";
import type { FixtureOptions, FixturePartBuilder, FixtureTracker, ThrowawayOptions, ThrowawaySettings, TicketProviders } from "../fixture-instance.types.ts";

/** The ports the throwaway host file names. Nothing listens on them: the fixture starts no server. */
const PORTS = { port: 47_901, uiPort: 47_902 } as const;

/** What a host that plans says of it: which files are plans, and how its planner is run. */
const PLANNING = { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "plan {key} into {dir}", state: "Planned" } } as const;

export function fixtureFiles(chosen: FixtureOptions["tracker"], { isPlanning }: Pick<ThrowawayOptions, "isPlanning">) {
  const directory = mkdtempSync(join(tmpdir(), "agent-org-fault-"));
  const { settings, hostPath } = removedOnThrow(directory, () => throwawaySettings(directory, { tracker: chosen?.block, isPlanning }));
  return { dir: directory, settings, hostPath };
}

/**
 * `make()`, with `directory` removed when it throws, so a fixture that could not be built leaves no folder behind.
 * @param directory the throwaway directory to remove when `make` throws
 * @param make the builder of the fixture's part, which may throw
 */
export function removedOnThrow<T>(directory: string, make: FixturePartBuilder<T>): T {
  try {
    return make();
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

/**
 * The throwaway host file, written into `directory` and read back the way the instance reads its own, so a key renamed in either `captureHost` (`capture.ts`) or the reader breaks the fixture and not a scenario.
 * @param directory the throwaway directory the host file and its folders are made in
 * @param options what differs from the default host
 * @param options.tracker the tracker block that replaces the default one, if any
 * @param options.isPlanning whether the host plans tickets
 */
function throwawaySettings(directory: string, { tracker, isPlanning }: ThrowawayOptions): ThrowawaySettings {
  const stateDirectory = join(directory, "state");
  const binDirectory = join(directory, "bin");
  const checkout = join(directory, "clone");
  for (const made of [join(stateDirectory, "tickets"), binDirectory, checkout]) mkdirSync(made, { recursive: true });
  const hostPath = join(directory, "host.json");
  const host = captureHost({ checkout, stateDir: stateDirectory, binDir: binDirectory, ...PORTS, keyPath: join(directory, "linear-key") });
  const tracked = tracker === undefined ? host : withTracker(host, tracker);
  const written = isPlanning ? { ...tracked, tickets: { ...(tracked.tickets as TicketProviders), ...PLANNING } } : tracked;
  writeFileSync(hostPath, `${JSON.stringify(written, null, 2)}\n`, { mode: 0o600 });
  return { settings: readTicketSettings({ [HOST_FILE_ENV]: hostPath }, undefined, directory), hostPath };
}

/**
 * `host` with its tracker block replaced by `tracker`. PURE.
 * @param host the host file's object
 * @param tracker the tracker block that replaces the host's
 */
function withTracker(host: Record<string, unknown>, tracker: FixtureTracker["block"]): Record<string, unknown> {
  const tickets = host.tickets as TicketProviders;
  return { ...host, tickets: { ...tickets, providers: { ...tickets.providers, tracker } } };
}
