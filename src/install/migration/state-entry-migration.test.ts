/** HEY-569: each entry of `~/.cache/atomaut` moves into the one default state directory, leaving a link, for a host that declares no `stateDir`. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { machine, markerOf, update } from "./state-directory-migration.test.support.ts";
import { migrateStateDirectories } from "./state-directory-migration.ts";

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
