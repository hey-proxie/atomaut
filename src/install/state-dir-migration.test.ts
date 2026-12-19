// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- the machine is a temporary HOME of real files; no token, key or GitHub call is made
/** The state-dir migration: `~/.cache/a11ign` moves into `~/.cache/atomaut` for a host that declares no `stateDir`, and stays put for one that does */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMANDS } from "../commands.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { type ServiceDeps } from "./service.ts";
import { migrateStateDirs } from "./state-dir-migration.ts";
import { migrateInstall } from "./tool-migrate.ts";

/**
 * A temporary home with a host file and the lines `migrateStateDirs` says on `warn`. `putState` lays a marker file under one of the two state
 * directories, so a move has something to carry and a test can read it back at the new home.
 * @param host the host file's content, or null for no host file at all
 */
function machine(host: Record<string, unknown> | null = {}) {
  const home = tmpDir("state-dir-migration-");
  const hostPath = join(home, "host.json");
  if (host !== null) writeFileSync(hostPath, `${JSON.stringify(host)}\n`);
  const warned: string[] = [];
  const seams = { home, hostPath, warn: (line: string) => { warned.push(line); } };
  const cacheDir = (name: string) => join(home, ".cache", name);
  const putState = (name: string) => {
    mkdirSync(cacheDir(name), { recursive: true });
    writeFileSync(join(cacheDir(name), "marker"), name);
  };
  return { home, hostPath, seams, warned, cacheDir, putState };
}

/**
 * The machine `migrateInstall` runs over: the fixture's real home, a service manager whose every call succeeds and is recorded, and the host
 * file at `hostPath`. `migrateInstall` needs a full `ServiceDeps` even to reach the state-dir move, so the choke-point tests stand one up.
 * @param home the fixture's home
 * @param hostPath the host file the migration's gate reads
 */
function serviceManager(home: string, hostPath: string): ServiceDeps {
  const binDir = join(home, "bin");
  mkdirSync(binDir, { recursive: true });
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  return {
    platform: "linux", env: { PATH: `${binDir}:/usr/bin`, ATOMAUT_HOST: hostPath }, home, uid: 1000, node: "/opt/node/bin/node",
    toolRoot: join(home, ".agent-org", "tool", "current"), commands: COMMANDS, user: "alice",
    exists: existsSync,
    read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    write: (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
    run: () => ({ status: 0, stdout: "", stderr: "" }),
  };
}

test("a host that declares no stateDir has its old directory moved into the new one", () => {
  const host = machine({});
  host.putState("a11ign");
  const lines = migrateStateDirs(host.seams);
  assert.deepEqual(lines, [`moved ${host.cacheDir("a11ign")} to ${host.cacheDir("atomaut")}`]);
  assert.equal(existsSync(host.cacheDir("a11ign")), false, "the old directory is gone");
  assert.equal(readFileSync(join(host.cacheDir("atomaut"), "marker"), "utf8"), "a11ign", "the state came with it");
  assert.deepEqual(host.warned, []);
});

test("a second run finds the old directory gone and moves nothing", () => {
  const host = machine({});
  host.putState("a11ign");
  assert.equal(migrateStateDirs(host.seams).length, 1, "the first run moves it");
  assert.deepEqual(migrateStateDirs(host.seams), [], "the second is silent");
  assert.deepEqual(host.warned, []);
});

test("a host that declares a stateDir keeps both directories untouched", () => {
  const host = machine({ stateDir: "/srv/acme/state" });
  host.putState("a11ign");
  assert.deepEqual(migrateStateDirs(host.seams), []);
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "the old directory stands for a host that reads its own");
  assert.equal(existsSync(host.cacheDir("atomaut")), false, "and no new one is made beside it");
  assert.deepEqual(host.warned, []);
});

test("a host that declares the old default by name keeps the directory it declared", () => {
  const host = machine();
  const declared = host.cacheDir("a11ign");
  writeFileSync(host.hostPath, `${JSON.stringify({ stateDir: declared })}\n`);
  host.putState("a11ign");
  assert.deepEqual(migrateStateDirs(host.seams), []);
  assert.equal(existsSync(declared), true, "the move would strand a host that declares the old default, so it is skipped");
});

test("when both directories are there, neither is touched and the refusal is said on warn", () => {
  const host = machine({});
  host.putState("a11ign");
  host.putState("atomaut");
  assert.deepEqual(migrateStateDirs(host.seams), []);
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /both there, so the state directory was not moved/);
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "neither directory is removed");
  assert.equal(existsSync(host.cacheDir("atomaut")), true);
});

test("a host with no old directory moves nothing and says nothing", () => {
  const host = machine({});
  assert.deepEqual(migrateStateDirs(host.seams), []);
  assert.deepEqual(host.warned, []);
  assert.equal(existsSync(host.cacheDir("atomaut")), false, "nothing is made from nothing");
});

test("a move the filesystem refuses is said on warn and leaves the old directory standing", () => {
  const host = machine({});
  host.putState("a11ign");
  const cache = dirname(host.cacheDir("a11ign"));
  chmodSync(cache, 0o555);
  const lines = migrateStateDirs(host.seams);
  chmodSync(cache, 0o755);
  assert.deepEqual(lines, [], "a refused move returns no line");
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /was not moved to/);
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "the old directory stands under a refusal");
});

test("the update that carries the move runs it: migrateInstall moves the directory for a host that declares no stateDir", () => {
  const host = machine({});
  host.putState("a11ign");
  const tool = join(host.home, ".agent-org", "tool");
  const lines = migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: {}, services: serviceManager(host.home, host.hostPath),
    hostPath: host.hostPath, binDir: join(host.home, "bin"), warn: (line) => { host.warned.push(line); },
  });
  assert.ok(lines.includes(`moved ${host.cacheDir("a11ign")} to ${host.cacheDir("atomaut")}`), "the update says the directory moved");
  assert.equal(existsSync(host.cacheDir("a11ign")), false, "the old directory is gone after the update");
  assert.equal(readFileSync(join(host.cacheDir("atomaut"), "marker"), "utf8"), "a11ign", "the state came with it");
});

test("the update leaves a host that declares a stateDir's directories untouched", () => {
  const host = machine({ stateDir: "/srv/acme/state" });
  host.putState("a11ign");
  const tool = join(host.home, ".agent-org", "tool");
  migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: {}, services: serviceManager(host.home, host.hostPath),
    hostPath: host.hostPath, binDir: join(host.home, "bin"), warn: (line) => { host.warned.push(line); },
  });
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "the old directory stands for a host that reads its own");
  assert.equal(existsSync(host.cacheDir("atomaut")), false, "and no new one is made beside it");
});
