/** HEY-600: the messaging files follow the `stateDir` of the host file that owns them, and are where they were for a host that declares none. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stateDirectory } from "../listen-program.ts";
import { selftestPaths } from "../selftest/selftest-state.ts";
import { defaultQueuePath } from "../session-queue-program.ts";
import { defaultLedgerPath } from "./ledger-path.ts";

/** A host file `name` in `home` that declares `stateDirectoryDeclared`, or none when it is absent. */
const hostFile = (home: string, name: string, stateDirectoryDeclared?: string) => write(join(home, name), JSON.stringify({ stateDir: stateDirectoryDeclared }));

function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** Every messaging path of the account at `home`, in `environment`, under `messaging`. */
function assertPathsUnder(home: string, environment: Record<string, string | undefined>, messaging: string): void {
  assert.equal(defaultLedgerPath(home, environment), join(messaging, "ledger.jsonl"));
  assert.equal(defaultQueuePath(home, environment), join(messaging, "chairman-session-queue.jsonl"));
  assert.deepEqual(selftestPaths(home, environment), { ledger: join(messaging, "selftest-ledger.jsonl"), state: join(messaging, "selftest-state.json") });
  assert.equal(stateDirectory(home, environment), messaging, "the listener's lock and offset");
}

test("HEY-600: with a declared stateDir the ledger, the queue, the self-test's files and the listener's folder are all under it", () => {
  const home = temporaryDirectory("ledger-path-");
  assertPathsUnder(home, { ATOMAUT_HOST: hostFile(home, "host.json", "/srv/state") }, "/srv/state/messaging");
});

test("HEY-600: with no stateDir, a relative one, or no host file, all are where they were", () => {
  const home = temporaryDirectory("ledger-path-");
  const messaging = join(home, ".local", "state", "atomaut", "messaging");
  assertPathsUnder(home, {}, messaging);
  assertPathsUnder(home, { ATOMAUT_HOST: hostFile(home, "none.json") }, messaging);
  assertPathsUnder(home, { ATOMAUT_HOST: hostFile(home, "relative.json", "state") }, messaging);
});

test("HEY-600: the installed services' host file owns the messaging state, so every process names one ledger", () => {
  const home = temporaryDirectory("ledger-path-");
  const services = hostFile(home, "project.json", "/srv/services");
  write(join(home, ".config", "systemd", "user", "acme-event-receiver.service"), `[Service]\nEnvironment=ATOMAUT_HOST=${services}\n`);
  const instance = hostFile(home, "instance.json", "/srv/instance");
  for (const environment of [{ ATOMAUT_HOST: services }, { ATOMAUT_HOST: instance }, {}]) {
    assertPathsUnder(home, environment, "/srv/services/messaging");
  }
});

test("HEY-600: with no variable and no services, the host file under the account's own home is the one read", () => {
  const home = temporaryDirectory("ledger-path-");
  hostFile(home, join(".atomaut", "host.json"), "/srv/under-home");
  assertPathsUnder(home, {}, "/srv/under-home/messaging");
});
