/** The state-dir migration: the old defaults move to their new names, and then each entry of `~/.cache/atomaut` into `~/.local/state/atomaut`, for a host that declares no `stateDir` */
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { type ServiceDependencies } from "../service.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { migrateStateDirectories } from "./state-directory-migration.ts";

/**
 * The marker a test lays in a state directory, read back.
 * @param directory the state directory that holds the marker
 */
const markerOf = (directory: string): string => readFileSync(join(directory, "marker"), "utf8");

/** A host that moved before a link was left, whose live run then recreated `path` under the old ticket directory. */
function recreatedByARun(path: string) {
  const host = machine({});
  host.putTicketState("atomaut");
  const file = join(host.ticketDirectory("agent-org"), "tickets", "worktrees", "HEY-277", "atomaut", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "cache");
  return { ...host, file };
}

/**
 * A temporary home with a host file and the lines `migrateStateDirs` says on `warn`. `putState` lays a marker file under one of the cache
 * state directories and `putTicketState` under one of the ticket-mode ones, so a move has something to carry and a test can read it back at
 * the new home. `putLabJobRecord` lays a record as the lab's playbook does, under the old cache directory, and returns its path.
 * @param host the host file's content, or null for no host file at all
 */
function machine(host: Record<string, unknown> | null = {}) {
  const home = temporaryDirectory("state-dir-migration-");
  const hostPath = join(home, "host.json");
  if (host !== null) writeFileSync(hostPath, `${JSON.stringify(host)}\n`);
  const warned: string[] = [];
  const seams = { home, hostPath, warn: (line: string) => { warned.push(line); } };
  const cacheDirectory = (name: string) => join(home, ".cache", name);
  const putState = (name: string) => {
    mkdirSync(cacheDirectory(name), { recursive: true });
    writeFileSync(join(cacheDirectory(name), "marker"), name);
  };
  const ticketDirectory = (name: string) => join(home, ".local", "state", name);
  const putTicketState = (name: string) => {
    mkdirSync(ticketDirectory(name), { recursive: true });
    writeFileSync(join(ticketDirectory(name), "marker"), name);
  };
  const putLabJobRecord = () => {
    const directory = join(cacheDirectory("a11ign"), "lab-jobs");
    mkdirSync(directory, { recursive: true });
    const record = join(directory, "record.json");
    writeFileSync(record, "{}");
    return record;
  };
  const movedEntry = (name: string) => `moved ${join(cacheDirectory("atomaut"), name)} to ${join(ticketDirectory("atomaut"), name)}`;
  return { home, hostPath, seams, warned, movedEntry, cacheDir: cacheDirectory, putState, ticketDirectory, putTicketState, putLabJobRecord };
}

test("a host that declares no stateDir has its old directory moved into the new one", () => {
  const host = machine({});
  host.putState("a11ign");
  const lines = migrateStateDirectories(host.seams);
  assert.deepEqual(lines, [`moved ${host.cacheDir("a11ign")} to ${host.cacheDir("atomaut")}`, host.movedEntry("marker")]);
  assert.equal(readlinkSync(host.cacheDir("a11ign")), host.cacheDir("atomaut"), "the old path is a link to the new one");
  assert.equal(markerOf(host.cacheDir("atomaut")), "a11ign", "the state came with it");
  assert.deepEqual(host.warned, []);
});

test("the ticket-mode directory moves into the new one for the same host", () => {
  const host = machine({});
  host.putTicketState("agent-org");
  const lines = migrateStateDirectories(host.seams);
  assert.deepEqual(lines, [`moved ${host.ticketDirectory("agent-org")} to ${host.ticketDirectory("atomaut")}`]);
  assert.equal(readlinkSync(host.ticketDirectory("agent-org")), host.ticketDirectory("atomaut"), "the old path is a link to the new one");
  assert.equal(markerOf(host.ticketDirectory("atomaut")), "agent-org", "the state came with it");
  assert.deepEqual(host.warned, []);
});

test("HEY-569: from the two oldest directories alone, one update ends with all state in the ticket-mode default", () => {
  const host = machine({});
  host.putState("a11ign");
  renameSync(join(host.cacheDir("a11ign"), "marker"), join(host.cacheDir("a11ign"), "wake-ledger"));
  host.putTicketState("agent-org");
  const lines = migrateStateDirectories(host.seams);
  assert.deepEqual(lines, [
    `moved ${host.cacheDir("a11ign")} to ${host.cacheDir("atomaut")}`,
    `moved ${host.ticketDirectory("agent-org")} to ${host.ticketDirectory("atomaut")}`,
    host.movedEntry("wake-ledger"),
  ]);
  const movedLedger = join(host.ticketDirectory("atomaut"), "wake-ledger");
  assert.equal(readFileSync(movedLedger, "utf8"), "a11ign", "all of it is in the one state directory");
  assert.equal(markerOf(host.ticketDirectory("atomaut")), "agent-org");
});

test("a pair left standing does not hold the other pair's move back", () => {
  const host = machine({});
  host.putState("a11ign");
  host.putState("atomaut");
  host.putTicketState("agent-org");
  const lines = migrateStateDirectories(host.seams);
  assert.equal(lines[0], `moved ${host.ticketDirectory("agent-org")} to ${host.ticketDirectory("atomaut")}`);
  assert.equal(host.warned.length, 1, "the cache pair's refusal is still said");
  assert.match(host.warned[0] ?? "", /both there, so the state directory was not moved/);
});

test("a second run finds only links at the old paths and moves nothing", () => {
  const host = machine({});
  host.putState("a11ign");
  host.putTicketState("agent-org");
  assert.equal(migrateStateDirectories(host.seams).length, 3, "the first run moves both, and the cache's marker entry, which is at both paths");
  assert.deepEqual(migrateStateDirectories(host.seams), [], "the second is silent");
  assert.deepEqual(host.warned, []);
});

test("a host that declares a stateDir keeps every old directory untouched", () => {
  const host = machine({ stateDir: "/srv/acme/state" });
  host.putState("a11ign");
  host.putTicketState("agent-org");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "the old cache directory stands for a host that reads its own");
  assert.equal(existsSync(host.cacheDir("atomaut")), false, "and no new one is made beside it");
  assert.equal(existsSync(host.ticketDirectory("agent-org")), true, "the old ticket-mode directory stands too");
  assert.equal(existsSync(host.ticketDirectory("atomaut")), false, "and no new one is made beside it");
  assert.deepEqual(host.warned, []);
});

test("a host that declares the old default by name keeps the directory it declared", () => {
  const host = machine();
  const declared = host.cacheDir("a11ign");
  writeFileSync(host.hostPath, `${JSON.stringify({ stateDir: declared })}\n`);
  host.putState("a11ign");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.equal(existsSync(declared), true, "the move would strand a host that declares the old default, so it is skipped");
});

test("when both cache directories are there, the old one is not touched and the refusal is said on warn", () => {
  const host = machine({});
  host.putState("a11ign");
  host.putState("atomaut");
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("marker")]);
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /both there, so the state directory was not moved/);
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "neither directory is removed");
  assert.equal(existsSync(host.cacheDir("atomaut")), true);
});

test("when both ticket-mode directories are there, neither is touched and the refusal is said on warn", () => {
  const host = machine({});
  host.putTicketState("agent-org");
  host.putTicketState("atomaut");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /both there, so the state directory was not moved/);
  assert.equal(existsSync(host.ticketDirectory("agent-org")), true, "neither directory is removed");
  assert.equal(existsSync(host.ticketDirectory("atomaut")), true);
});

test("HEY-254: an old cache directory that holds only the playbook's lab-jobs is left alone without a warning", () => {
  const host = machine({});
  const record = host.putLabJobRecord();
  host.putState("atomaut");
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("marker")]);
  assert.deepEqual(host.warned, []);
  assert.equal(readFileSync(record, "utf8"), "{}", "the record stays where the playbook wrote it");
  assert.equal(markerOf(host.cacheDir("atomaut")), "atomaut", "the new directory is untouched");
});

test("HEY-254: updates after the playbook recreates lab-jobs say nothing", () => {
  const host = machine({});
  host.putState("a11ign");
  assert.equal(migrateStateDirectories(host.seams).length, 2, "the first run moves the old directory and its entry");
  host.putLabJobRecord();
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("lab-jobs")], "the record is written through the link, so it is an entry like any other");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.deepEqual(host.warned, []);
});

test("HEY-254: lab-jobs beside other state still warns", () => {
  const host = machine({});
  const record = host.putLabJobRecord();
  host.putState("a11ign");
  host.putState("atomaut");
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("marker")]);
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /both there, so the state directory was not moved/);
  assert.equal(existsSync(record), true, "the old directory is not touched");
  assert.equal(markerOf(host.cacheDir("a11ign")), "a11ign");
  assert.equal(markerOf(host.cacheDir("atomaut")), "atomaut");
});

test("HEY-254: the ticket-mode pair has no such exception", () => {
  const host = machine({});
  mkdirSync(join(host.ticketDirectory("agent-org"), "lab-jobs"), { recursive: true });
  host.putTicketState("atomaut");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /both there, so the state directory was not moved/);
});

test("HEY-254: an empty old directory is nothing to warn about, and the ticket-mode one becomes the link", () => {
  const host = machine({});
  mkdirSync(host.cacheDir("a11ign"), { recursive: true });
  mkdirSync(host.ticketDirectory("agent-org"), { recursive: true });
  host.putState("atomaut");
  host.putTicketState("atomaut");
  assert.equal(migrateStateDirectories(host.seams).length, 2, "the ticket-mode directory's link, and the cache's marker entry");
  assert.equal(readlinkSync(host.ticketDirectory("agent-org")), host.ticketDirectory("atomaut"));
  assert.deepEqual(host.warned, []);
});

test("HEY-280: files a live run recreated in the old ticket-mode directory are set aside in the new one, and the old path becomes the link", () => {
  const host = recreatedByARun("node_modules/.cache/x");
  const [line = ""] = migrateStateDirectories(host.seams);
  const aside = line.split(" aside in ", 2)[1] ?? "";
  const newTicketDirectory = host.ticketDirectory("atomaut");
  assert.ok(aside.startsWith(join(newTicketDirectory, "left-in-old-")), line);
  assert.equal(readFileSync(join(aside, "tickets", "worktrees", "HEY-277", "atomaut", "node_modules", ".cache", "x"), "utf8"), "cache");
  assert.equal(readlinkSync(host.ticketDirectory("agent-org")), host.ticketDirectory("atomaut"));
  assert.deepEqual(host.warned, []);
});

test("HEY-280: an old ticket-mode directory that holds a git worktree is left alone and said", () => {
  const host = recreatedByARun(".git");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.match(host.warned.join(','), /both there, so the state directory was not moved/);
  assert.equal(readFileSync(host.file, "utf8"), "cache");
});

test("HEY-254: an old directory that cannot be listed still warns", () => {
  const host = machine({});
  host.putState("atomaut");
  writeFileSync(host.cacheDir("a11ign"), "a file, so listing it fails for any user");
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("marker")]);
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /both there, so the state directory was not moved/);
});

test("a host with no old directory moves nothing and says nothing", () => {
  const host = machine({});
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.deepEqual(host.warned, []);
  assert.equal(existsSync(host.cacheDir("atomaut")), false, "nothing is made from nothing");
});

test("a move the filesystem refuses is said on warn and leaves the old directory standing", () => {
  const host = machine({});
  host.putState("a11ign");
  const cache = dirname(host.cacheDir("a11ign"));
  chmodSync(cache, 0o555);
  const lines = migrateStateDirectories(host.seams);
  chmodSync(cache, 0o755);
  assert.deepEqual(lines, [], "a refused move returns no line");
  assert.equal(host.warned.length, 1);
  assert.match(host.warned[0] ?? "", /was not moved to/);
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "the old directory stands under a refusal");
});

test("the update that carries the move runs it: migrateInstall moves the directories for a host that declares no stateDir", () => {
  const host = machine({});
  host.putState("a11ign");
  renameSync(join(host.cacheDir("a11ign"), "marker"), join(host.cacheDir("a11ign"), "wake-ledger"));
  host.putTicketState("agent-org");
  const tool = join(host.home, ".agent-org", "tool");
  const lines = migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: {}, services: serviceManager(host.home, host.hostPath),
    hostPath: host.hostPath, binDir: join(host.home, "bin"), warn: (line) => { host.warned.push(line); },
  });
  assert.ok(lines.includes(`moved ${host.cacheDir("a11ign")} to ${host.cacheDir("atomaut")}`), "the update says the cache directory moved");
  assert.ok(lines.includes(`moved ${host.ticketDirectory("agent-org")} to ${host.ticketDirectory("atomaut")}`), "and the ticket-mode directory");
  assert.equal(readlinkSync(host.cacheDir("a11ign")), host.cacheDir("atomaut"), "the old cache path leads to it");
  const movedLedger = join(host.ticketDirectory("atomaut"), "wake-ledger");
  assert.equal(readFileSync(movedLedger, "utf8"), "a11ign", "the state came with it");
  assert.equal(readlinkSync(host.ticketDirectory("agent-org")), host.ticketDirectory("atomaut"), "the old ticket-mode path leads to it");
  assert.equal(markerOf(host.ticketDirectory("atomaut")), "agent-org", "its state came with it");
});

test("the update leaves a host that declares a stateDir's directories untouched", () => {
  const host = machine({ stateDir: "/srv/acme/state" });
  host.putState("a11ign");
  host.putTicketState("agent-org");
  const tool = join(host.home, ".agent-org", "tool");
  migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: {}, services: serviceManager(host.home, host.hostPath),
    hostPath: host.hostPath, binDir: join(host.home, "bin"), warn: (line) => { host.warned.push(line); },
  });
  assert.equal(existsSync(host.cacheDir("a11ign")), true, "the old cache directory stands for a host that reads its own");
  assert.equal(existsSync(host.cacheDir("atomaut")), false, "and no new one is made beside it");
  assert.equal(existsSync(host.ticketDirectory("agent-org")), true, "the old ticket-mode directory stands too");
  assert.equal(existsSync(host.ticketDirectory("atomaut")), false, "and no new one is made beside it");
});

const update = (host: ReturnType<typeof machine>) => {
  const tool = join(host.home, ".agent-org", "tool");
  return migrateInstall({
    oldRoot: join(tool, "versions", "v0.1.0"), tool, home: host.home, env: {}, services: serviceManager(host.home, host.hostPath),
    hostPath: host.hostPath, binDir: join(host.home, "bin"), warn: (line) => { host.warned.push(line); },
  });
};

/**
 * The machine `migrateInstall` runs over: the fixture's real home, a service manager whose every call succeeds and is recorded, and the host
 * file at `hostPath`. `migrateInstall` needs a full `ServiceDependencies` even to reach the state-dir move, so the choke-point tests stand one up.
 * @param home the fixture's home
 * @param hostPath the host file the migration's gate reads
 */
function serviceManager(home: string, hostPath: string): ServiceDependencies {
  const binDirectory = join(home, "bin");
  mkdirSync(binDirectory, { recursive: true });
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  return {
    platform: "linux", env: { PATH: `${binDirectory}:/usr/bin`, ATOMAUT_HOST: hostPath }, home, uid: 1000, node: "/opt/node/bin/node",
    toolRoot: join(home, ".agent-org", "tool", "current"), commands: COMMANDS, user: "alice",
    exists: existsSync,
    read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    write: (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
    run: () => ({ status: 0, stdout: "", stderr: "" }),
  };
}

function assertMoved({ cache, state }: ReturnType<typeof cacheState>) {
  for (const name of ["wake-ledger", "trace"]) assert.equal(readlinkSync(join(cache, name)), join(state, name), name);
  assert.equal(readFileSync(join(state, "wake-ledger"), "utf8"), "old ledger");
  assert.equal(readFileSync(join(state, "trace", "events"), "utf8"), "old events");
}

/** A host that declares no `stateDir`, with a file, a folder and `tmp` in `~/.cache/atomaut`, on `host` or on one laid for it. */
function cacheState(host = machine({})) {
  const [cache, state] = [host.cacheDir("atomaut"), host.ticketDirectory("atomaut")];
  mkdirSync(join(cache, "trace"), { recursive: true });
  mkdirSync(join(cache, "tmp"));
  writeFileSync(join(cache, "wake-ledger"), "old ledger");
  writeFileSync(join(cache, "trace", "events"), "old events");
  writeFileSync(join(cache, "tmp", "kept"), "temporary");
  return { ...host, cache, state };
}

test("HEY-569: each entry of the cache directory moves and leaves a link, and `tmp` stays; a second run says nothing", () => {
  const host = cacheState();
  assert.deepEqual(migrateStateDirectories(host.seams).toSorted((a, b) => a.localeCompare(b)), [host.movedEntry("trace"), host.movedEntry("wake-ledger")]);
  assertMoved(host);
  assert.equal(lstatSync(host.cache).isDirectory(), true, "the folder itself stays a folder");
  assert.equal(lstatSync(join(host.cache, "tmp")).isDirectory(), true);
  assert.equal(readFileSync(join(host.cache, "tmp", "kept"), "utf8"), "temporary");
  assert.equal(existsSync(join(host.state, "tmp")), false);
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.deepEqual(host.warned, []);
});

test("HEY-569: with only `tmp` in the cache directory, no state directory is made", () => {
  const host = machine({});
  mkdirSync(join(host.cacheDir("atomaut"), "tmp"), { recursive: true });
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.equal(existsSync(host.ticketDirectory("atomaut")), false);
});

test("HEY-569: a host that declares a stateDir keeps every entry where it is", () => {
  const host = cacheState(machine({ stateDir: "/srv/acme/state" }));
  update(host);
  assert.equal(lstatSync(join(host.cache, "wake-ledger")).isFile(), true);
  assert.equal(existsSync(host.state), false);
});

for (const { what, name, read } of [{ what: "a file", name: "wake-ledger", read: "" }, { what: "a folder", name: "trace", read: "events" }]) {
  test(`HEY-569: ${what} at both paths keeps the new one, sets the old one aside beside it, and says so in one line`, () => {
    const host = cacheState();
    const next = join(host.state, name);
    mkdirSync(read === "" ? host.state : next, { recursive: true });
    writeFileSync(join(next, read), "new");
    const lines = migrateStateDirectories(host.seams).filter((line) => line.startsWith("set what was left"));
    assert.equal(lines.length, 1);
    const aside = readdirSync(host.state).find((entry) => entry.startsWith("left-in-old-")) ?? "";
    assert.ok(aside.endsWith(`-${name}`), aside);
    assert.equal(lines[0], `set what was left in ${join(host.cache, name)} aside in ${join(host.state, aside)}`);
    assert.equal(readFileSync(join(next, read), "utf8"), "new", "the new one is unchanged");
    assert.equal(readFileSync(join(host.state, aside, read), "utf8"), read === "" ? "old ledger" : "old events");
    assert.equal(readlinkSync(join(host.cache, name)), next);
    assert.deepEqual(host.warned, []);
  });
}

test("HEY-569: an entry's move killed after the rename is finished by the next one", () => {
  const host = cacheState();
  mkdirSync(host.state, { recursive: true });
  symlinkSync(join(host.state, "wake-ledger"), join(host.cache, "wake-ledger.moved-link"), "dir");
  renameSync(join(host.cache, "wake-ledger"), join(host.state, "wake-ledger"));
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("trace")]);
  assertMoved(host);
  assert.equal(existsSync(join(host.cache, "wake-ledger.moved-link")), false);
});

test("HEY-569: an entry the filesystem will not rename is reached at its new path, and the next update moves it", () => {
  const host = cacheState();
  mkdirSync(join(host.cache, "wake-ledger.moved-link"));
  migrateStateDirectories(host.seams);
  assert.match(host.warned.join("\n"), /wake-ledger was not moved to/);
  assert.equal(readFileSync(join(host.state, "wake-ledger"), "utf8"), "old ledger");
  renameSync(join(host.cache, "wake-ledger.moved-link"), join(host.home, "out-of-the-way"));
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("wake-ledger")]);
  assertMoved(host);
});

test("HEY-569: a refused host file leaves each entry readable at its new path, and the next update moves them", () => {
  const host = cacheState();
  chmodSync(host.hostPath, 0o400);
  update(host);
  assert.match(host.warned.join("\n"), /no folder was moved to its new name/);
  for (const name of ["wake-ledger", "trace"]) assert.equal(readlinkSync(join(host.state, name)), join(host.cache, name), name);
  assert.equal(existsSync(join(host.state, "tmp")), false);
  chmodSync(host.hostPath, 0o600);
  update(host);
  assertMoved(host);
});

test("HEY-569: held on a host with the two oldest names, the entries are found through the new ones, and the next update ends with all state in one", () => {
  const host = machine({});
  host.putState("a11ign");
  renameSync(join(host.cacheDir("a11ign"), "marker"), join(host.cacheDir("a11ign"), "wake-ledger"));
  host.putTicketState("agent-org");
  chmodSync(host.hostPath, 0o400);
  update(host);
  const ledger = join(host.ticketDirectory("atomaut"), "wake-ledger");
  assert.equal(readFileSync(ledger, "utf8"), "a11ign");
  chmodSync(host.hostPath, 0o600);
  update(host);
  assert.equal(lstatSync(ledger).isFile(), true);
  assert.equal(markerOf(host.ticketDirectory("atomaut")), "agent-org");
});

test("HEY-569: a path the host file holds into a moved entry is rewritten, from the oldest name too, and one into `tmp` is not", () => {
  const host = machine({});
  host.putState("a11ign");
  mkdirSync(join(host.cacheDir("a11ign"), "tmp"));
  const absolute = join(host.cacheDir("atomaut"), "marker");
  writeFileSync(host.hostPath, JSON.stringify({ a: "~/.cache/a11ign/marker", b: absolute, c: "~/.cache/atomaut/tmp/x" }));
  update(host);
  assert.deepEqual(JSON.parse(readFileSync(host.hostPath, "utf8")), {
    a: "~/.local/state/atomaut/marker", b: join(host.ticketDirectory("atomaut"), "marker"), c: "~/.cache/atomaut/tmp/x",
  });
});

for (const { what, from, to } of [
  { what: "the cache directory is a link to the state directory", from: (host: ReturnType<typeof machine>) => host.cacheDir("atomaut"), to: (host: ReturnType<typeof machine>) => host.ticketDirectory("atomaut") },
  { what: "the state directory is a link to the cache directory", from: (host: ReturnType<typeof machine>) => host.ticketDirectory("atomaut"), to: (host: ReturnType<typeof machine>) => host.cacheDir("atomaut") },
]) {
  test(`HEY-569: when ${what}, no entry is moved or set aside`, () => {
    const host = machine({});
    mkdirSync(to(host), { recursive: true });
    mkdirSync(dirname(from(host)), { recursive: true });
    writeFileSync(join(to(host), "wake-ledger"), "only copy");
    symlinkSync(to(host), from(host), "dir");
    assert.deepEqual(migrateStateDirectories(host.seams), []);
    assert.deepEqual(readdirSync(to(host)), ["wake-ledger"]);
    const onlyCopy = join(to(host), "wake-ledger");
    assert.equal(lstatSync(onlyCopy).isFile(), true);
    assert.deepEqual(host.warned, []);
  });
}

test("HEY-569: a cache directory that cannot be listed is said", () => {
  const host = cacheState();
  chmodSync(host.cache, 0o000);
  const lines = migrateStateDirectories(host.seams);
  chmodSync(host.cache, 0o755);
  assert.deepEqual(lines, []);
  assert.match(host.warned.join("\n"), /the entries of .*atomaut were not moved/);
});

test("HEY-569: a dangling entry under a cache directory that is linked to the state directory is left as it is", () => {
  const host = machine({});
  const [state, cache] = [host.ticketDirectory("atomaut"), host.cacheDir("atomaut")];
  mkdirSync(state, { recursive: true });
  mkdirSync(dirname(cache), { recursive: true });
  symlinkSync(state, cache, "dir");
  const entry = join(state, "trace");
  symlinkSync(join(host.home, "unmounted"), entry, "dir");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.deepEqual(readdirSync(state), ["trace"]);
  assert.equal(readlinkSync(entry), join(host.home, "unmounted"));
});

test("HEY-569: an update that moves nothing still finishes an entry's move that was cut short, so the old path leads to it", () => {
  const host = cacheState();
  mkdirSync(host.state, { recursive: true });
  const [old, next] = [join(host.cache, "wake-ledger"), join(host.state, "wake-ledger")];
  symlinkSync(next, `${old}.moved-link`, "dir");
  renameSync(old, next);
  chmodSync(host.hostPath, 0o400);
  update(host);
  assert.equal(readlinkSync(old), next);
  assert.equal(existsSync(`${old}.moved-link`), false);
});

test("HEY-569: an entry whose new path leads to the old file by another spelling is left as it is, never set aside into a loop", () => {
  const host = cacheState();
  const alias = join(host.home, "alias");
  symlinkSync(host.cache, alias, "dir");
  mkdirSync(host.state, { recursive: true });
  symlinkSync(join(alias, "wake-ledger"), join(host.state, "wake-ledger"), "dir");
  assert.deepEqual(migrateStateDirectories(host.seams), [host.movedEntry("trace")]);
  assert.equal(readFileSync(join(host.state, "wake-ledger"), "utf8"), "old ledger");
  assert.equal(lstatSync(join(host.cache, "wake-ledger")).isFile(), true);
});

test("HEY-569: a cache directory that is a file has no entry to move, and nothing is said of it", () => {
  const host = machine({});
  const cache = host.cacheDir("atomaut");
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, "not a folder");
  assert.deepEqual(migrateStateDirectories(host.seams), []);
  assert.deepEqual(host.warned, []);
});

test("HEY-569: a refused host file says nothing once every entry has moved", () => {
  const host = cacheState();
  update(host);
  host.warned.length = 0;
  chmodSync(host.hostPath, 0o400);
  update(host);
  assert.deepEqual(host.warned, []);
});
