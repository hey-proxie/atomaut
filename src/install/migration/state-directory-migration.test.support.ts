/** Test support: the hosts `state-directory-migration.test.ts` and `state-entry-migration.test.ts` migrate. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { type ServiceDependencies } from "../service.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";

/**
 * The marker a test lays in a state directory, read back.
 * @param directory the state directory that holds the marker
 */
export const markerOf = (directory: string): string => readFileSync(join(directory, "marker"), "utf8");

/** Run the update's move over `host`, its warnings kept with the host's. */
export const update = (host: ReturnType<typeof machine>) => {
  const tool = join(host.home, ".agent-org", "tool");
  return migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: {}, services: serviceManager(host.home, host.hostPath),
    hostPath: host.hostPath, binDir: join(host.home, "bin"), warn: (line) => { host.warned.push(line); },
  });
};

/**
 * A temporary home with a host file and the lines `migrateStateDirs` says on `warn`. `putState` lays a marker file under one of the cache
 * state directories and `putTicketState` under one of the ticket-mode ones, so a move has something to carry and a test can read it back at
 * the new home. `putLabJobRecord` lays a record as the lab's playbook does, under the old cache directory, and returns its path.
 * @param host the host file's content, or null for no host file at all
 */
export function machine(host: Record<string, unknown> | null = {}) {
  const home = temporaryDirectory("state-dir-migration-");
  const hostPath = join(home, "host.json");
  if (host !== null) writeFileSync(hostPath, `${JSON.stringify(host)}\n`);
  const warned: string[] = [];
  const seams = { home, hostPath, warn: (line: string) => { warned.push(line); } };
  return { home, hostPath, seams, warned, ...stateDirectoriesOf(home) };
}

/** The cache and ticket-mode state directories under `home`, and what lays state in them. */
function stateDirectoriesOf(home: string) {
  const cacheDirectory = (name: string) => join(home, ".cache", name);
  const ticketDirectory = (name: string) => join(home, ".local", "state", name);
  return {
    cacheDir: cacheDirectory, ticketDirectory,
    putState: (name: string) => { layMarker(cacheDirectory(name), name); },
    putTicketState: (name: string) => { layMarker(ticketDirectory(name), name); },
    putLabJobRecord: () => layLabJobRecord(cacheDirectory("a11ign")),
    movedEntry: (name: string) => `moved ${join(cacheDirectory("atomaut"), name)} to ${join(ticketDirectory("atomaut"), name)}`,
  };
}

/** Make `directory` with a `marker` file that holds `name`. */
function layMarker(directory: string, name: string): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "marker"), name);
}

/** Lay a lab job's record under `cacheDirectory`, and return its path. */
function layLabJobRecord(cacheDirectory: string): string {
  const directory = join(cacheDirectory, "lab-jobs");
  mkdirSync(directory, { recursive: true });
  const record = join(directory, "record.json");
  writeFileSync(record, "{}");
  return record;
}

/**
 * The machine `migrateInstall` runs over: the fixture's real home, a service manager whose every call succeeds, and the host
 * file at `hostPath`. `migrateInstall` needs a full `ServiceDependencies` even to reach the state-dir move, so the choke-point tests stand one up.
 * @param home the fixture's home
 * @param hostPath the host file the migration's gate reads
 */
export function serviceManager(home: string, hostPath: string): ServiceDependencies {
  const binDirectory = join(home, "bin");
  mkdirSync(binDirectory, { recursive: true });
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  return {
    platform: "linux", env: { PATH: `${binDirectory}:/usr/bin`, ATOMAUT_HOST: hostPath }, home, uid: 1000, node: "/opt/node/bin/node",
    toolRoot: join(home, ".agent-org", "tool", "current"), commands: COMMANDS, user: "alice", exists: existsSync, ...REAL_FILES, run: succeed,
  };
}

/** A service manager's call that succeeds and says nothing. */
const succeed = () => ({ status: 0, stdout: "", stderr: "" });

/** The real files, as a service manager reads and writes them. */
const REAL_FILES = {
  read: (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null),
  write: (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
};
