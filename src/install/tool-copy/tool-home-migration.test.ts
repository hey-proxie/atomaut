// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- the machine is a temporary HOME of real files; no token, key or GitHub call is made
/** The tool-home migration: `~/.agent-org` moves into `~/.atomaut`, and the host file's pointer and the atomaut command follow it */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { shimTextFor } from "../shell-command/launcher.ts";
import { unitFor, type ServiceDependencies } from "../service.ts";
import { migrateInstall } from "./tool-migrate.ts";
import { migrateToolHome } from "./tool-home-migration.ts";

/**
 * A temporary home with a bin directory for the command and the lines `migrateToolHome` says on `warn`. `putOldHome` lays the old home with a
 * marker file, so a move has something to carry and a test can read it back at the new home.
 */
function machine() {
  const home = temporaryDirectory("tool-home-migration-");
  const binDirectory = join(home, "bin");
  mkdirSync(binDirectory, { recursive: true });
  const warned: string[] = [];
  const seams = { home, binDir: binDirectory, warn: (line: string) => { warned.push(line); } };
  const oldDirectory = join(home, ".agent-org");
  const newDirectory = join(home, ".atomaut");
  const putOldHome = () => {
    mkdirSync(oldDirectory, { recursive: true });
    writeFileSync(join(oldDirectory, "marker"), "old home");
  };
  return { home, binDir: binDirectory, seams, warned, oldDir: oldDirectory, newDir: newDirectory, putOldHome };
}

/**
 * The machine `migrateInstall` runs over: a service manager whose every call succeeds and reads the real filesystem, and the host file at
 * `hostPath`. `migrateInstall` needs a full `ServiceDependencies` even to reach the tool-home move, so the choke-point test stands one up.
 * @param home the fixture's home
 * @param hostPath the host file the migration reads
 */
function serviceManager(home: string, hostPath: string): ServiceDependencies {
  return {
    platform: "linux", env: { ATOMAUT_HOST: hostPath }, home, uid: 1000, node: "/opt/node/bin/node",
    toolRoot: join(home, ".atomaut", "tool", "current"), commands: COMMANDS, user: "alice",
    exists: existsSync,
    read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    write: (path, text) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); },
    run: () => ({ status: 0, stdout: "", stderr: "" }),
  };
}

test("the old tool home moves into the new one, and its contents come with it", () => {
  const fixture = machine();
  fixture.putOldHome();
  const lines = migrateToolHome(fixture.seams);
  assert.deepEqual(lines, [`moved ${fixture.oldDir} to ${fixture.newDir}`]);
  assert.equal(readlinkSync(fixture.oldDir), fixture.newDir, "the old path is a link to the new home");
  assert.equal(readFileSync(join(fixture.newDir, "marker"), "utf8"), "old home", "the contents came with it");
  assert.deepEqual(fixture.warned, []);
});

test("a second run finds only the link at the old path and moves nothing", () => {
  const fixture = machine();
  fixture.putOldHome();
  assert.equal(migrateToolHome(fixture.seams).length, 1, "the first run moves it");
  assert.deepEqual(migrateToolHome(fixture.seams), [], "the second is silent");
  assert.deepEqual(fixture.warned, []);
});

test("when both homes are there and the old one holds more than an update writes, neither is touched and the refusal is said on warn", () => {
  const fixture = machine();
  fixture.putOldHome();
  mkdirSync(fixture.newDir, { recursive: true });
  assert.deepEqual(migrateToolHome(fixture.seams), []);
  assert.equal(fixture.warned.length, 1);
  assert.match(fixture.warned[0] ?? "", /both there, so the tool home was not moved/);
  assert.equal(existsSync(fixture.oldDir), true, "neither home is removed");
  assert.equal(existsSync(fixture.newDir), true);
});

test("HEY-280: an old home that holds only what an update wrote after the move is set aside in the new one, and the old path becomes the link", () => {
  const fixture = machine();
  mkdirSync(fixture.newDir, { recursive: true });
  mkdirSync(join(fixture.oldDir, "logs"), { recursive: true });
  writeFileSync(join(fixture.oldDir, "update-status.json"), "{}");
  writeFileSync(join(fixture.oldDir, "herdr-status.json"), "{}");
  const [line = ""] = migrateToolHome(fixture.seams);
  const aside = line.split(" aside in ", 2)[1] ?? "";
  assert.ok(aside.startsWith(join(fixture.newDir, "left-in-old-")), line);
  assert.equal(readFileSync(join(aside, "update-status.json"), "utf8"), "{}");
  assert.equal(readlinkSync(fixture.oldDir), fixture.newDir);
  assert.deepEqual([migrateToolHome(fixture.seams), fixture.warned], [[], []], "the next update has nothing to say");
});

test("HEY-280: a move that was killed before the pointer and the command were rewritten is finished by the next update", () => {
  const fixture = machine();
  fixture.putOldHome();
  migrateToolHome(fixture.seams);
  writeFileSync(join(fixture.newDir, "host-file"), `${join(fixture.oldDir, "host.json")}\n`);
  const shim = join(fixture.binDir, "atomaut");
  writeFileSync(shim, shimTextFor(join(fixture.oldDir, "tool")));
  assert.equal(migrateToolHome(fixture.seams).length, 2);
  assert.equal(readFileSync(join(fixture.newDir, "host-file"), "utf8").trim(), join(fixture.newDir, "host.json"));
  assert.equal(readFileSync(shim, "utf8"), shimTextFor(join(fixture.newDir, "tool")));
});

test("a home that is not there moves nothing and says nothing", () => {
  const fixture = machine();
  assert.deepEqual(migrateToolHome(fixture.seams), []);
  assert.deepEqual(fixture.warned, []);
  assert.equal(existsSync(fixture.newDir), false, "nothing is made from nothing");
});

test("a move the filesystem refuses is said on warn and leaves the old home standing", () => {
  const fixture = machine();
  fixture.putOldHome();
  chmodSync(fixture.home, 0o555);
  const lines = migrateToolHome(fixture.seams);
  chmodSync(fixture.home, 0o755);
  assert.deepEqual(lines, [], "a refused move returns no line");
  assert.equal(fixture.warned.length, 1);
  assert.match(fixture.warned[0] ?? "", /was not moved to/);
  assert.equal(existsSync(fixture.oldDir), true, "the old home stands under a refusal");
});

test("the host file's pointer is rewritten when it recorded a path inside the old home", () => {
  const fixture = machine();
  fixture.putOldHome();
  writeFileSync(join(fixture.oldDir, "host-file"), `${join(fixture.oldDir, "host.json")}\n`);
  const lines = migrateToolHome(fixture.seams);
  assert.ok(lines.some((line) => line.startsWith("pointed ") && line.includes("host-file")), "the pointer rewrite is said");
  assert.equal(readFileSync(join(fixture.newDir, "host-file"), "utf8").trim(), join(fixture.newDir, "host.json"), "the pointer names the moved home");
});

test("a pointer that names a path outside the old home is left as it is", () => {
  const fixture = machine();
  fixture.putOldHome();
  const outside = join(fixture.home, "repos", "witness", ".agent-org", "host.json");
  writeFileSync(join(fixture.oldDir, "host-file"), `${outside}\n`);
  migrateToolHome(fixture.seams);
  assert.equal(readFileSync(join(fixture.newDir, "host-file"), "utf8").trim(), outside, "a checkout's host file is not rewritten");
});

test("the atomaut command is re-rendered against the new home when it bakes the old one in", () => {
  const fixture = machine();
  fixture.putOldHome();
  const shim = join(fixture.binDir, "atomaut");
  writeFileSync(shim, shimTextFor(join(fixture.oldDir, "tool")));
  migrateToolHome(fixture.seams);
  assert.equal(readFileSync(shim, "utf8"), shimTextFor(join(fixture.newDir, "tool")), "the command runs the new home's current");
});

test("a command written for another home is left as it is", () => {
  const fixture = machine();
  fixture.putOldHome();
  const shim = join(fixture.binDir, "atomaut");
  writeFileSync(shim, shimTextFor("/opt/elsewhere/tool"));
  migrateToolHome(fixture.seams);
  assert.equal(readFileSync(shim, "utf8"), shimTextFor("/opt/elsewhere/tool"), "a custom home's command is not re-pointed");
});

test("the update that carries the move runs it: migrateInstall moves the tool home", () => {
  const fixture = machine();
  fixture.putOldHome();
  const hostPath = join(fixture.home, "host.json");
  writeFileSync(hostPath, "{}\n");
  const tool = join(fixture.oldDir, "tool");
  const lines = migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: fixture.home, env: {}, services: serviceManager(fixture.home, hostPath),
    hostPath, binDir: fixture.binDir, warn: (line) => { fixture.warned.push(line); },
  });
  assert.ok(lines.includes(`moved ${fixture.oldDir} to ${fixture.newDir}`), "the update says the tool home moved");
  assert.equal(readlinkSync(fixture.oldDir), fixture.newDir, "the old path is a link to the new home after the update");
  assert.equal(readFileSync(join(fixture.newDir, "marker"), "utf8"), "old home", "its contents came with it");
});

test("the update that carries the move rewrites a stale unit onto the new home, not the removed one", () => {
  const fixture = machine();
  fixture.putOldHome();
  const hostPath = join(fixture.oldDir, "host.json");
  writeFileSync(hostPath, JSON.stringify({ tickets: { port: 4899 }, tool: "/old/checkout" }) + "\n");
  writeFileSync(join(fixture.oldDir, "host-file"), `${hostPath}\n`);
  const staleEnvironment = { ATOMAUT_HOME: fixture.oldDir, ATOMAUT_HOST: hostPath };
  const services = { ...serviceManager(fixture.home, hostPath), env: staleEnvironment };
  const stale = unitFor("instance", { ...services, toolRoot: join(fixture.oldDir, "tool", "current") });
  services.write(stale.path, stale.text);
  const lines = migrateInstall({
    oldRoot: "/old/checkout", tool: join(fixture.oldDir, "tool"), home: fixture.home, env: staleEnvironment, services,
    hostPath, binDir: fixture.binDir, warn: (line) => { fixture.warned.push(line); },
  });
  const stood = join(fixture.newDir, "tool", "current");
  assert.ok(lines.includes(`moved ${fixture.oldDir} to ${fixture.newDir}`), "the tool home moved");
  const unit = readFileSync(stale.path, "utf8");
  assert.ok(unit.includes(stood), `the unit on disk now runs through ${stood}`);
  assert.ok(!unit.includes(fixture.oldDir), "the unit no longer names the home that is gone");
  assert.ok(unit.includes(join(fixture.newDir, "host.json")), "the unit names the host file under the new home");
  const newHostPath = join(fixture.newDir, "host.json");
  assert.equal(JSON.parse(readFileSync(newHostPath, "utf8")).tool, stood, "the host file's tool names where the tool stands");
});