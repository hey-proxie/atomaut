// @ts-check
/**
 * HEY-320: Node never removes a compile-cache entry. Every case here runs over a temporary cache folder and atomaut home, with a fake `/proc` or a given set of Nodes, and an injected clock, pause
 * and pressure read: none touches the real cache or the real home.
 * @module
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, lutimesSync, mkdirSync, opendirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";
import { cacheRootOf, DOOMED_PREFIX } from "./cache-root.ts";
import { isResting, runCommand, TIMER_RUN_MS, type CommandDeps } from "./command.ts";
import { recordsReads } from "./mounts.ts";
import { execStartNodes, nodesInUse, type NodesInUse } from "./nodes-in-use.ts";
import { LOOK_PAUSE_MS, LOOKS_PER_PAUSE, PRESSURE_WAIT_MS } from "./pace.ts";
import { clearingAllowedPath, statusPath } from "./status.ts";

const UID = 1000;
const DAY = 24 * 60 * 60 * 1000;
/** A run's "now" is well ahead of the machine's clock, so every folder made here was created before it, and ages are set from it. */
const NOW = Date.now() + 100 * DAY;
const USED = "v24.21.0-x64-964aae3f-1000";
const UNUSED = "v22.22.1-x64-9ac5647c-1000";
const NODES: NodesInUse = { versions: new Set(["24.21.0"]), unsure: [] };

type Host = { home: string; root: string; deps: CommandDeps; pauses: number[] };

test("an unused version's folder goes whole, and a used version's stays", () => {
  const at = host();
  noPile(at);
  const gone = folder(at.root, UNUSED, { entries: { a: 1, b: 30 } });
  const kept = folder(at.root, USED, { entries: { c: 1 } });
  timer(at);
  assert.equal(existsSync(gone), false);
  assert.equal(existsSync(join(at.root, DOOMED_PREFIX + UNUSED)), false);
  assert.deepEqual(readdirSync(kept), ["c"]);
  assert.equal(status(at).removed.entries, 2);
  assert.equal(status(at).bytesEstimated, true);
});

test("an unused version's folder stays when it was written to in the last 24 hours, or when the search for Nodes cannot be trusted", () => {
  const busy = host();
  noPile(busy);
  const written = folder(busy.root, UNUSED, { entries: { a: 1 }, written: 0.5 });
  timer(busy);
  assert.deepEqual(readdirSync(written), ["a"]);

  const unsure = host({ nodes: () => ({ versions: new Set(), unsure: ["/proc could not be read: EACCES"] }) });
  noPile(unsure);
  const held = folder(unsure.root, UNUSED, { entries: { a: 1 } });
  const lines = timer(unsure);
  assert.deepEqual(readdirSync(held), ["a"]);
  assert.ok(lines.some((line) => line.includes("no folder is taken whole: /proc could not be read")), lines.join("\n"));
});

test("the search for Nodes finds the running and the installed ones, and says when it cannot list /proc", () => {
  const home = tmpDirForFile("compile-cache-nodes-");
  const proc = join(home, "proc");
  const binary = (path: string) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, path); return path; };
  const running = binary(join(home, "running", "node"));
  mkdirSync(join(proc, "7"), { recursive: true });
  symlinkSync(running, join(proc, "7", "exe"));
  const onPath = binary(join(home, "onpath", "node"));
  const local = binary(join(home, ".local", "bin", "node"));
  const nvm = binary(join(home, ".nvm", "versions", "node", "v20.0.0", "bin", "node"));
  const unit = binary(join(home, "from-unit", "node"));
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  writeFileSync(join(home, ".config", "systemd", "user", "x.service"), "[Service]\nExecStart=-%h/from-unit/node app.js\n");
  const versions: Record<string, string> = { [join(proc, "7", "exe")]: "v1.0.0", [onPath]: "v2.0.0", [local]: "v3.0.0", [nvm]: "v4.0.0", [unit]: "v5.0.0" };
  const found = nodesInUse({ home, pathEnv: join(home, "onpath"), procRoot: proc, versionOf: (path) => `${versions[path]}\n` });
  assert.deepEqual([...found.versions].sort(), ["1.0.0", "2.0.0", "3.0.0", "4.0.0", "5.0.0"]);
  assert.deepEqual(found.unsure, []);

  const blind = nodesInUse({ home, pathEnv: "", procRoot: join(home, "no-proc"), versionOf: () => "v9.9.9" });
  assert.match(blind.unsure.join("\n"), /no-proc could not be read/);
  const silent = nodesInUse({ home, pathEnv: "", procRoot: proc, versionOf: () => { throw new Error("spawnSync ETIMEDOUT"); } });
  assert.match(silent.unsure.join("\n"), /did not say its version: spawnSync ETIMEDOUT/);
  assert.deepEqual(execStartNodes("ExecStart=/usr/bin/nice /opt/n/bin/node x\n# ExecStart=/no/node\n", "/h"), ["/opt/n/bin/node"]);
});

test("a run stopped half way through an unused folder is finished by the next, though the Node is back", () => {
  const at = host({ nodes: () => ({ versions: new Set(["24.21.0", "22.22.1"]), unsure: [] }) });
  noPile(at);
  const doomed = folder(at.root, DOOMED_PREFIX + UNUSED, { entries: { a: 0 }, written: 0 });
  timer(at);
  assert.equal(existsSync(doomed), false);

  const clock = new Map([["at", NOW]] as const);
  const slow = host({ now: () => clock.get("at")!, openDir: outOfTimeAfter(clock, 3) });
  noPile(slow);
  folder(slow.root, UNUSED, { entries: { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1, h: 1 } });
  timer(slow);
  const left = readdirSync(join(slow.root, DOOMED_PREFIX + UNUSED));
  assert.equal(left.length, 6, "two entries went before the time ran out on the third");
  assert.equal(status(slow).complete, false);
  timer({ ...slow, deps: { ...slow.deps, now: () => NOW + 2 * DAY } });
  assert.deepEqual(readdirSync(slow.root), []);
});

/** A directory stream after whose `entries`-th entry of a doomed folder the run's time is up on `clock`. */
function outOfTimeAfter(clock: Map<"at", number>, entries: number): NonNullable<CommandDeps["openDir"]> {
  let read = 0;
  return (path) => {
    const stream = opendirSync(path);
    return {
      readSync: () => {
        if (path.includes(DOOMED_PREFIX) && ++read === entries) clock.set("at", NOW + TIMER_RUN_MS);
        return stream.readSync();
      },
      closeSync: () => stream.closeSync(),
    };
  };
}

test("in the current version's folder an entry neither written nor read for 7 days goes, and the folder stays", () => {
  const at = host();
  noPile(at);
  const dir = folder(at.root, USED, { entries: { old: 8, young: 6 } });
  timer(at);
  assert.deepEqual(readdirSync(dir), ["young"]);
  assert.deepEqual([status(at).removed.entries, status(at).left.entries, status(at).complete], [1, 1, true]);
  assert.ok(status(at).removed.bytes > 0);
});

test("an entry in use (an old write and a recent read) stays where reads are recorded, and goes on a noatime mount", () => {
  assert.deepEqual(afterAPassOn("rw,relatime"), ["in-use"]);
  assert.deepEqual(afterAPassOn("rw,noatime"), []);
});

/** What is left, on a mount with `options`, of one entry written long ago and read yesterday. */
function afterAPassOn(options: string): string[] {
  const at = host({ mountInfo: () => `22 1 8:1 / / ${options} shared:1 - ext4 /dev/sda rw\n` });
  noPile(at);
  const dir = folder(at.root, USED, { entries: {} });
  aged(join(dir, "in-use"), 30, 1);
  timer(at);
  return readdirSync(dir);
}

test("the mount that holds the cache is the deepest one above it", () => {
  const info = "1 0 8:1 / / rw,noatime - ext4 a rw\n2 1 8:2 / /home rw,relatime - ext4 b rw\n3 1 8:3 / /homework rw,noatime - ext4 c rw\n";
  assert.equal(recordsReads(info, "/home/x/.cache/node-compile-cache"), true);
  assert.equal(recordsReads(info, "/var/node-compile-cache"), false);
});

const pressed = (avg10: number) => `some avg10=50.00 avg60=1.00 avg300=1.00 total=1\nfull avg10=${avg10.toFixed(2)} avg60=1.00 avg300=1.00 total=1\n`;

test("nothing is removed while io full avg10 is 10 or more, and removal goes on once it falls", () => {
  let reads = 0;
  let dir = "";
  const seen: number[] = [];
  const at = host({ pressure: () => { seen.push(readdirSync(dir).length); return pressed(reads++ < 3 ? 10 : 9.99); } });
  noPile(at);
  dir = folder(at.root, USED, { entries: { a: 8, b: 8 } });
  timer(at);
  assert.deepEqual(seen, [2, 2, 2, 2]);
  assert.deepEqual(at.pauses, [PRESSURE_WAIT_MS, PRESSURE_WAIT_MS, PRESSURE_WAIT_MS]);
  assert.deepEqual(readdirSync(dir), []);
});

test("a host that stays pressed has nothing removed, and the run ends at its time", () => {
  const at = host({ pressure: () => pressed(40) });
  noPile(at);
  const dir = folder(at.root, USED, { entries: { a: 8 } });
  timer(at);
  assert.deepEqual(readdirSync(dir), ["a"]);
  assert.equal(status(at).complete, false);
  assert.equal(at.pauses.reduce((sum, ms) => sum + ms, 0), TIMER_RUN_MS);
});

test("it pauses 1 s after every 100 removals and 250 ms after every 1,000 entries looked at", () => {
  const at = host();
  noPile(at);
  const dir = folder(at.root, USED, { entries: {} });
  for (let i = 0; i < 1000; i++) aged(join(dir, `e${i}`), i < 250 ? 8 : 1);
  timer(at);
  assert.deepEqual(at.pauses.filter((ms) => ms === 1000).length, 2);
  assert.deepEqual(at.pauses.filter((ms) => ms === 250).length, 1);
});

test("the folder is read one entry at a time, never as a whole listing", () => {
  const events: string[] = [];
  const at = host({
    openDir: (path) => {
      const stream = opendirSync(path);
      return {
        readSync: () => {
          const entry = stream.readSync();
          if (entry && path.endsWith(USED)) events.push(`read ${readdirSync(path).length}`);
          return entry;
        },
        closeSync: () => stream.closeSync(),
      };
    },
  });
  noPile(at);
  folder(at.root, USED, { entries: { a: 8, b: 8, c: 8 } });
  timer(at);
  assert.deepEqual(events, ["read 3", "read 2", "read 1"]);
});

test("nothing outside the cache folder is touched: links are unlinked or left as themselves, and foreign names are left", () => {
  const at = host();
  noPile(at);
  const outside = join(at.home, "outside");
  mkdirSync(outside);
  const target = aged(join(outside, "target"), 30);
  const used = folder(at.root, USED, { entries: {} });
  symlinkSync(target, join(used, "link-to-file"));
  symlinkSync(outside, join(used, "link-to-dir"));
  for (const link of ["link-to-file", "link-to-dir"]) lutimesSync(join(used, link), new Date(NOW - 30 * DAY), new Date(NOW - 30 * DAY));
  symlinkSync(outside, join(at.root, UNUSED));
  const foreign = folder(at.root, "not-a-version", { entries: { a: 30 } });
  const other = folder(at.root, "v22.22.1-x64-9ac5647c-1001", { entries: { a: 30 } });
  mkdirSync(join(used, "sub"));
  const lines = timer(at);
  assert.deepEqual(readdirSync(outside), ["target"]);
  assert.deepEqual(readdirSync(used), ["sub"]);
  assert.equal(lstatSync(join(at.root, UNUSED)).isSymbolicLink(), true);
  assert.deepEqual([readdirSync(foreign), readdirSync(other)], [["a"], ["a"]]);
  assert.ok(lines.includes("  3 unrecognised name(s) left alone"), lines.join("\n"));
  assert.ok(lines.some((line) => line.endsWith("sub is a directory and was left")), lines.join("\n"));
});

test("a root that is a link, or is not named node-compile-cache, is refused and nothing behind it changes", () => {
  const linked = host();
  const elsewhere = join(linked.home, "elsewhere", "node-compile-cache");
  mkdirSync(elsewhere, { recursive: true });
  folder(elsewhere, UNUSED, { entries: { a: 30 } });
  const link = join(linked.home, "node-compile-cache");
  symlinkSync(elsewhere, link);
  assert.throws(() => timer({ ...linked, deps: { ...linked.deps, env: { NODE_COMPILE_CACHE: link } } }), /is a symbolic link/);
  assert.throws(() => timer({ ...linked, deps: { ...linked.deps, env: { NODE_COMPILE_CACHE: join(linked.home, "elsewhere") } } }), /is not named node-compile-cache/);
  assert.deepEqual(readdirSync(join(elsewhere, UNUSED)), ["a"]);
});

test("the cache is the one NODE_COMPILE_CACHE names, unless that is a session's own", () => {
  assert.equal(cacheRootOf({ NODE_COMPILE_CACHE: "/srv/node-compile-cache" }, "/h"), "/srv/node-compile-cache");
  assert.equal(cacheRootOf({ NODE_COMPILE_CACHE: "/h/.cache/atomaut/tmp/run-t-HEY-1/node-compile-cache" }, "/h"), "/h/.cache/node-compile-cache");
  assert.equal(cacheRootOf({ NODE_COMPILE_CACHE: "relative" }, "/h"), "/h/.cache/node-compile-cache");
});

test("a path spelled with a trailing or doubled slash is the same cache: a link is still refused, and a real folder is still cleared", () => {
  const at = host();
  noPile(at);
  folder(at.root, UNUSED, { entries: { a: 30 } });
  const link = join(at.home, "link", "node-compile-cache");
  mkdirSync(join(at.home, "link"));
  symlinkSync(at.root, link);
  assert.throws(() => timer({ ...at, deps: { ...at.deps, env: { NODE_COMPILE_CACHE: `${link}/` } } }), /is a symbolic link/);
  timer({ ...at, deps: { ...at.deps, env: { NODE_COMPILE_CACHE: `${at.home}//.cache/./node-compile-cache/` } } });
  assert.deepEqual(readdirSync(at.root), []);
});

test("permission given while a pass runs is not followed by a day's rest", () => {
  const at = host();
  runCommand([], at.deps);
  folder(at.root, USED, { entries: { old: 30 } });
  const during = host({
    ...at.deps,
    openDir: (path) => {
      runCommand(["--allow-clearing"], at.deps);
      return opendirSync(path);
    },
  });
  timer({ ...at, deps: { ...during.deps, home: at.home } });
  assert.equal(status(at).lastTimerPass, undefined);
});

test("a pass whose time runs out before the last removal does not call itself complete", () => {
  const clock = new Map([["at", NOW]] as const);
  const at = host({ now: () => clock.get("at")!, pause: (ms) => { if (ms === LOOK_PAUSE_MS) clock.set("at", NOW + TIMER_RUN_MS); } });
  noPile(at);
  const dir = folder(at.root, USED, { entries: {} });
  for (let i = 0; i < LOOKS_PER_PAUSE; i++) aged(join(dir, `e${i}`), 8);
  timer(at);
  assert.equal(readdirSync(dir).length, 1);
  assert.equal(status(at).complete, false);
});

test("a folder that cannot be renamed is still counted as left", () => {
  const at = host();
  noPile(at);
  const stuck = folder(at.root, DOOMED_PREFIX + UNUSED, { entries: {} });
  mkdirSync(join(stuck, "sub"));
  folder(at.root, UNUSED, { entries: { a: 30, b: 30 } });
  const lines = timer(at);
  assert.equal(status(at).left.entries, 2);
  assert.ok(lines.some((line) => line.includes("could not be renamed")), lines.join("\n"));
});

test("a run writes its status though another run's half-written file is in the way", () => {
  const at = host();
  noPile(at);
  mkdirSync(`${statusPath({}, at.home)}.tmp`);
  timer(at);
  assert.equal(status(at).complete, true);
});

test("a folder that is only counted comes after the folders whose limit this run keeps", () => {
  const opened: string[] = [];
  const at = host({ openDir: (path) => inNameOrder(path, opened) });
  folder(at.root, UNUSED, { entries: { a: 30 } });
  folder(at.root, USED, { entries: { b: 30 } });
  timer(at);
  assert.deepEqual(opened.slice(1), [USED, UNUSED]);
  opened.length = 0;
  runCommand(["--allow-clearing"], at.deps);
  timer(at);
  assert.deepEqual(opened.slice(1), [DOOMED_PREFIX + UNUSED, USED]);
});

/** A directory stream of `path` in name order, which notes the folder in `opened`. */
function inNameOrder(path: string, opened: string[]): ReturnType<NonNullable<CommandDeps["openDir"]>> {
  opened.push(basename(path));
  const entries = readdirSync(path, { withFileTypes: true }).toSorted((left, right) => left.name.localeCompare(right.name));
  return { readSync: () => entries.shift() ?? null, closeSync: () => {} };
}

test("a service link that leads nowhere does not stop the search for Nodes", () => {
  const home = tmpDirForFile("compile-cache-dangling-");
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  symlinkSync(join(home, "gone"), join(home, ".config", "systemd", "user", "gone.service"));
  assert.deepEqual(nodesInUse({ home, pathEnv: "", procRoot: home, versionOf: () => "v1.0.0" }).unsure, []);
});

/** A host whose first run is now: what is there already is the pile. Its folders were made before that run, their entries written before it. */
function piled(): Host {
  const at = host();
  folder(at.root, USED, { entries: { "old-pile": 30, young: 1 } });
  folder(at.root, UNUSED, { entries: { a: 30 } });
  return at;
}

test("a start with no flag removes nothing, and lists what waits", () => {
  const at = piled();
  const lines = runCommand([], at.deps);
  assert.deepEqual([readdirSync(join(at.root, USED)).sort(), readdirSync(join(at.root, UNUSED))], [["old-pile", "young"], ["a"]]);
  assert.match(lines.at(-1)!, /^compile-cache removed=0 removed_bytes=0 left=1 left_bytes=\d+ waiting=2 waiting_bytes=\d+ complete=true$/);
  assert.equal(status(at).firstRunAt, new Date(NOW).toISOString());

  const allowed = { ...at, deps: { ...at.deps, env: {} } };
  runCommand(["--allow-clearing"], allowed.deps);
  runCommand([], allowed.deps);
  assert.deepEqual(readdirSync(join(at.root, UNUSED)), ["a"], "with permission too, a start with no flag removes nothing");
});

test("without permission the timer removes an expired entry newer than the first run and lists an older one; with it both go", () => {
  const at = piled();
  runCommand([], at.deps);
  const later = { ...at, deps: { ...at.deps, now: () => NOW + 20 * DAY } };
  aged(join(at.root, USED, "newer"), -1);
  timer(later);
  assert.deepEqual(readdirSync(join(at.root, USED)).sort(), ["old-pile", "young"]);
  assert.deepEqual(readdirSync(join(at.root, UNUSED)), ["a"], "an unused folder made before the first run waits, under its own name");
  assert.deepEqual([status(at).removed.entries, status(at).waiting.entries], [1, 3]);

  runCommand(["--allow-clearing"], later.deps);
  assert.equal(existsSync(clearingAllowedPath({}, at.home)), true);
  timer(later);
  assert.deepEqual(readdirSync(at.root), [USED]);
  assert.deepEqual(readdirSync(join(at.root, USED)), []);
  assert.equal(status(at).waiting.entries, 0);

  runCommand(["--hold-clearing"], later.deps);
  assert.equal(existsSync(clearingAllowedPath({}, at.home)), false);
});

test("the timer rests 24 hours after a pass that was complete or removed nothing, and --allow-clearing ends the rest", () => {
  const at = host();
  noPile(at);
  folder(at.root, USED, { entries: {} });
  timer(at);
  aged(join(at.root, USED, "old"), 8);
  assert.match(timer(at)[0]!, /nothing to do yet/);
  runCommand(["--allow-clearing"], at.deps);
  timer(at);
  assert.deepEqual(readdirSync(join(at.root, USED)), []);

  const pass = ({ complete, removed }: { complete: boolean; removed: number }) => ({ firstRunAt: new Date(NOW).toISOString(), lastTimerPass: { endedAt: new Date(NOW).toISOString(), complete, removed } });
  assert.equal(isResting(pass({ complete: false, removed: 5 }), NOW + 1), false, "an unfinished pass that removed goes on at once");
  assert.equal(isResting(pass({ complete: false, removed: 0 }), NOW + 1), true);
  assert.equal(isResting(pass({ complete: true, removed: 5 }), NOW + DAY), false);
});

function host(extra: Partial<CommandDeps> = {}): Host {
  const home = tmpDirForFile("compile-cache-");
  const root = join(home, ".cache", "node-compile-cache");
  mkdirSync(root, { recursive: true });
  const pauses: number[] = [];
  const clock = { at: NOW };
  const deps: CommandDeps = {
    env: {}, home, uid: UID, nodes: () => NODES, now: () => clock.at, pause: (ms) => { pauses.push(ms); clock.at += ms; }, pressure: () => null, mountInfo: () => null,
    ...extra,
  };
  return { home, root, deps, pauses };
}

/** Writes `path`, last written `written` and last read `read` days before the run. */
function aged(path: string, written: number, read: number = written): string {
  writeFileSync(path, "code");
  utimesSync(path, new Date(NOW - read * DAY), new Date(NOW - written * DAY));
  return path;
}

function folder(root: string, name: string, { entries, written = 30 }: { entries: Record<string, number>; written?: number }): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [entry, days] of Object.entries(entries)) aged(join(dir, entry), days);
  utimesSync(dir, new Date(NOW - written * DAY), new Date(NOW - written * DAY));
  return dir;
}

const status = (at: Host) => JSON.parse(readFileSync(statusPath({}, at.home), "utf8"));
/** The host's first run was long after every entry and folder here were written and made, unless a case says otherwise: nothing is the pile, for the host `at`. */
const noPile = (at: Host) => { mkdirSync(join(at.home, ".atomaut"), { recursive: true }); writeFileSync(statusPath({}, at.home), JSON.stringify({ firstRunAt: new Date(NOW - 1000 * DAY).toISOString() })); };
const timer = (at: Host) => runCommand(["--timer"], at.deps);
