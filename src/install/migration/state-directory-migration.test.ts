/** The state-dir migration: the old defaults move to their new names, and then each entry of `~/.cache/atomaut` into `~/.local/state/atomaut`, for a host that declares no `stateDir` */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import { machine, markerOf, serviceManager } from "./state-directory-migration.test.support.ts";
import { migrateStateDirectories } from "./state-directory-migration.ts";

/** A host that moved before a link was left, whose live run then recreated `path` under the old ticket directory. */
function recreatedByARun(path: string) {
  const host = machine({});
  host.putTicketState("atomaut");
  const file = join(host.ticketDirectory("agent-org"), "tickets", "worktrees", "HEY-277", "atomaut", path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "cache");
  return { ...host, file };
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
