// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every input is a herdr configuration folder in a temporary directory or an injected stand-in; no `herdr`, `gh` or network is reached
/**
 * What `doctor` reports of the herdr plugin copies a reinstall left on disk (HEY-87).
 * @module
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { formatBytes, herdrCopiesChecks, readHerdrCopies, realHerdrCopiesDependencies } from "./herdr-copies.ts";
import type { Folders, GenerationOptions, HerdrCopies, HerdrCopiesDependencies } from "./herdr-copies.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

const PLUGIN = "devswha.ovis";
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

/**
 * A herdr configuration folder. Its `generation` makes the installation `<plugin>/<generation>` as herdr 0.9.5 does, with a `checkout/` and, unless `inUse` is false, an `.in-use` lease file, and returns
 * the checkout. Its `read` runs `readHerdrCopies` with a `plugins.json` that lists each of `roots`, through `dependencies`.
 */
function herdrConfig() {
  const config = temporaryDirectory("herdr-copies-");
  const installations = join(config, "plugins", "github-installations");
  return {
    config,
    installations,
    generation(generation: string, { inUse = true, plugin = PLUGIN }: GenerationOptions = {}): string {
      const folder = join(installations, plugin, generation);
      mkdirSync(join(folder, "checkout"), { recursive: true });
      writeFileSync(join(folder, "checkout", "herdr-plugin.toml"), "id = 'x'\n");
      if (inUse) writeFileSync(join(folder, ".in-use"), "");
      return join(folder, "checkout");
    },
    read(roots: readonly string[], dependencies?: HerdrCopiesDependencies): HerdrCopies | null {
      return readHerdrCopies(config, JSON.stringify(roots.map((plugin_root) => ({ plugin_id: PLUGIN, plugin_root }))), dependencies);
    },
  };
}

const sizes = (bytes: number | null): HerdrCopiesDependencies => ({ ...realHerdrCopiesDependencies, usage: () => bytes });

/** Every path under `root`, sorted, so two reads of a tree can be compared. */
function listing(root: string): string[] {
  return readdirSync(root, { recursive: true }).map(String).toSorted(compareCodeUnits);
}

test("HEY-87: of one current generation, three left ones and one with no .in-use file, the three are left, the one without a lease is only counted, and the current one is never left", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  const left = ["200-0", "200-1", "300-0"].map((generation) => join(herdr.installations, PLUGIN, generation));
  for (const generation of ["200-0", "200-1", "300-0"]) herdr.generation(generation);
  herdr.generation("400-0", { inUse: false });
  const copies = herdr.read([current], sizes(7));
  assert.deepEqual(copies?.left.map(({ path }) => path).toSorted(compareCodeUnits), left);
  assert.deepEqual(copies?.left.map(({ plugin }) => plugin), [PLUGIN, PLUGIN, PLUGIN]);
  assert.equal(copies?.untracked, 1);
  assert.equal(copies?.dir, herdr.installations);
  assert.equal(copies?.bytes, 7);
});

test("HEY-87: a generation with no .in-use file is untracked and not left, whatever else is true of it", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  herdr.generation("200-0", { inUse: false });
  assert.deepEqual(herdr.read([current], sizes(0)), { dir: herdr.installations, left: [], untracked: 1, bytes: 0, unreadable: [] });
});

test("HEY-87: a plugin_root given through a symlink or a `..` alias of the current checkout still marks that generation current", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  herdr.generation("200-0");
  const alias = join(herdr.config, "alias");
  symlinkSync(current, alias);
  assert.deepEqual(herdr.read([alias], sizes(1))?.left.map(({ path }) => path), [join(herdr.installations, PLUGIN, "200-0")], "a symlink");
  const dotted = join(herdr.installations, PLUGIN, "200-0", "..", "100-0", "checkout");
  assert.deepEqual(herdr.read([dotted], sizes(1))?.left.map(({ path }) => path), [join(herdr.installations, PLUGIN, "200-0")], "a `..` path");
  const inside = join(alias, "server");
  mkdirSync(join(current, "server"));
  assert.deepEqual(herdr.read([inside], sizes(1))?.left.map(({ path }) => path), [join(herdr.installations, PLUGIN, "200-0")], "a root inside the checkout");
});

test("HEY-87: a plugin_root in a folder named like `..x` inside the checkout is still inside it, and one that does not exist yet is compared by its nearest existing ancestor", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  herdr.generation("200-0");
  const left = [join(herdr.installations, PLUGIN, "200-0")];
  assert.deepEqual(herdr.read([join(current, "..x")], sizes(1))?.left.map(({ path }) => path), left, "a folder whose name starts with two dots");
  const linked = join(herdr.config, "linked-installations");
  symlinkSync(herdr.installations, linked);
  const throughLink = join(linked, PLUGIN, "100-0", "checkout", "not-there-yet", "server");
  assert.deepEqual(herdr.read([throughLink], sizes(1))?.left.map(({ path }) => path), left, "a root that is not there, reached through a symlink");
});

test("HEY-87: two plugins.json entries for one repository (an id rename) protect both of their generations, and an entry of another plugin protects its own", () => {
  const herdr = herdrConfig();
  const first = herdr.generation("100-0");
  const renamed = herdr.generation("100-1", { plugin: "devswha.herdr-web-ui" });
  const other = herdr.generation("100-2", { plugin: "someone.else" });
  herdr.generation("200-0");
  const left = herdr.read([first, renamed, other], sizes(1))?.left.map(({ path }) => path);
  assert.deepEqual(left, [join(herdr.installations, PLUGIN, "200-0")]);
  assert.equal(herdr.read([first], sizes(1))?.left.length, 3, "with only one of them listed, the other two are left");
});

test("HEY-87: every entry's root counts, whatever else it holds: one with no plugin_root, a relative one and a missing one protect nothing and break nothing", () => {
  const herdr = herdrConfig();
  herdr.generation("100-0");
  const text = JSON.stringify([{ plugin_id: "a" }, { plugin_id: "b", plugin_root: "relative/checkout" }, { plugin_id: "c", plugin_root: join(herdr.config, "gone") }, "text", null]);
  assert.equal(readHerdrCopies(herdr.config, text, sizes(1))?.left.length, 1);
});

test("HEY-87: no github-installations folder (herdr up to 0.9.4) gives null, and so does a missing, unparseable or non-list plugins.json", () => {
  const none = temporaryDirectory("herdr-copies-none-");
  assert.equal(readHerdrCopies(none, "[]"), null, "no github-installations");
  const herdr = herdrConfig();
  herdr.generation("100-0");
  assert.equal(readHerdrCopies(herdr.config, null), null, "no plugins.json");
  assert.equal(readHerdrCopies(herdr.config, "{ not json"), null, "unparseable");
  assert.equal(readHerdrCopies(herdr.config, JSON.stringify({ plugins: [] })), null, "not a list");
  assert.deepEqual(herdrCopiesChecks(null), []);
});

/** The real disk with the folders at `blocked` (paths) read as `Folders` says. */
const blocking = (blocked: Readonly<Record<string, Folders>>): HerdrCopiesDependencies => ({ ...sizes(1), folders: (path) => blocked[path] ?? realHerdrCopiesDependencies.folders(path) });

const DENIED: Folders = { kind: "unreadable", why: "EACCES" };

test("HEY-87: an installations folder that is there and cannot be read is unreadable, not empty: no count is given, and a warning row says so", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  herdr.generation("200-0");
  const copies = herdr.read([current], blocking({ [herdr.installations]: DENIED }));
  assert.deepEqual(copies, { dir: herdr.installations, left: [], untracked: 0, bytes: 0, unreadable: [{ path: herdr.installations, why: "EACCES" }] });
  const rows = herdrCopiesChecks(copies);
  assert.deepEqual(rows.map(({ name }) => name), ["herdr plugin installations"], "no `no plugin copy waits` row for a folder that was not read");
  assert.deepEqual([rows[0].ok, rows[0].warning, "repair" in rows[0]], [true, true, false]);
  assert.equal(rows[0].detail, `${herdr.installations} (EACCES) cannot be read, so the plugin copies in it are not counted`);
  assert.equal(rows[0].fix, `make ${herdr.installations} readable by the account that runs atomaut, then run \`atomaut doctor\` again`);
});

test("HEY-87: a plugin folder that cannot be read is said beside the count of the rest, and a missing folder is not unreadable", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  herdr.generation("200-0");
  herdr.generation("300-0", { plugin: "someone.else" });
  const locked = join(herdr.installations, "someone.else");
  const copies = herdr.read([current], blocking({ [locked]: DENIED }));
  assert.deepEqual([copies?.left.length, copies?.unreadable], [1, [{ path: locked, why: "EACCES" }]]);
  const rows = herdrCopiesChecks(copies);
  assert.deepEqual(rows.map(({ name }) => name), ["herdr plugin copies", "herdr plugin installations"]);
  assert.equal(rows[1].detail, `${locked} (EACCES) cannot be read, so the plugin copies in it are not counted`);
  const gone = herdr.read([current], blocking({ [locked]: { kind: "absent" } }));
  assert.deepEqual([gone?.left.length, gone?.unreadable], [1, []]);
});

test("HEY-87: the real folder reading says absent for a path that is not there or not a folder, and unreadable, with the error code, for one it may not read", { skip: process.getuid?.() === 0 }, () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  assert.deepEqual(realHerdrCopiesDependencies.folders(join(herdr.config, "no-such-folder")), { kind: "absent" });
  assert.deepEqual(realHerdrCopiesDependencies.folders(join(current, "herdr-plugin.toml")), { kind: "absent" }, "a file");
  chmodSync(herdr.installations, 0o000);
  const read = realHerdrCopiesDependencies.folders(herdr.installations);
  const copies = herdr.read([current]);
  chmodSync(herdr.installations, 0o700);
  assert.deepEqual(read, { kind: "unreadable", why: "EACCES" });
  assert.deepEqual(copies?.unreadable, [{ path: herdr.installations, why: "EACCES" }]);
});

test("HEY-87: the disk usage is asked once, for the left folders only, and not at all when none is left; a failing or timed-out one gives bytes null", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  const asked: (readonly string[])[] = [];
  const spy: HerdrCopiesDependencies = { ...realHerdrCopiesDependencies, usage: (paths) => { asked.push(paths); return 5; } };
  assert.equal(herdr.read([current], spy)?.bytes, 0);
  assert.deepEqual(asked, [], "nothing left, no du");
  herdr.generation("200-0");
  herdr.generation("300-0");
  assert.equal(herdr.read([current], spy)?.bytes, 5);
  assert.deepEqual(asked.map((paths) => [...paths].toSorted(compareCodeUnits)), [[join(herdr.installations, PLUGIN, "200-0"), join(herdr.installations, PLUGIN, "300-0")]]);
  assert.equal(herdr.read([current], sizes(null))?.bytes, null);
});

test("HEY-87: the real disk usage keeps the size of a folder it could not read in full, and gives null when it names no size", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  const first = herdr.generation("200-0");
  writeFileSync(join(first, "big"), Buffer.alloc(2 * MIB));
  const copies = herdr.read([current]);
  assert.equal(copies?.left.length, 1);
  assert.ok((copies?.bytes ?? 0) >= 2 * MIB, `du counted ${copies?.bytes}`);
  const locked = join(first, "locked");
  mkdirSync(locked);
  writeFileSync(join(locked, "inside"), Buffer.alloc(MIB));
  chmodSync(locked, 0o000);
  const partial = realHerdrCopiesDependencies.usage([first]);
  chmodSync(locked, 0o700);
  const reading = process.getuid?.() === 0 ? "root reads it all" : "partial";
  assert.ok((partial ?? 0) >= 2 * MIB, `${reading}: du counted ${partial}`);
  assert.equal(realHerdrCopiesDependencies.usage([join(herdr.config, "no-such-folder")]), null);
  assert.equal(realHerdrCopiesDependencies.usage([]), 0);
});

test("HEY-87: reading changes nothing on disk", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  herdr.generation("200-0");
  herdr.generation("300-0", { inUse: false });
  const before = listing(herdr.config);
  herdr.read([current]);
  herdrCopiesChecks(herdr.read([current]));
  assert.deepEqual(listing(herdr.config), before);
});

const copiesOf = (count: number, bytes: number | null, untracked = 0): HerdrCopies => ({
  dir: "/h/.config/herdr/plugins/github-installations",
  left: Array.from({ length: count }, (_, index) => ({ path: `/h/.config/herdr/plugins/github-installations/${PLUGIN}/${index}-0`, plugin: PLUGIN })),
  untracked,
  bytes,
  unreadable: [],
});

const FIX = "at a quiet moment, with no live run on the board, run `atomaut stop herdr` then `atomaut start herdr`: herdr frees every copy nothing uses when it starts (every pane restarts once)";

test("HEY-87: nothing left is an ok row with no fix", () => {
  assert.deepEqual(herdrCopiesChecks(copiesOf(0, 0)), [{ name: "herdr plugin copies", ok: true, detail: "no plugin copy waits for herdr to free it", fix: null }]);
});

test("HEY-87: one or two copies under a gibibyte are an ok row that says how many and how big, with no warning and no fix", () => {
  assert.deepEqual(herdrCopiesChecks(copiesOf(1, 350 * MIB)), [{ name: "herdr plugin copies", ok: true, detail: "1 older plugin copy (350 MB) waits for herdr to free it when it next starts", fix: null }]);
  const two = herdrCopiesChecks(copiesOf(2, GIB - 1))[0];
  assert.deepEqual([two.ok, two.warning, two.fix], [true, undefined, null]);
  assert.equal(two.detail, "2 older plugin copies (1024 MB) wait for herdr to free them when it next starts");
});

test("HEY-87: three left copies warn with the stop/start step, naming the plugin folders and the size", () => {
  const [row] = herdrCopiesChecks(copiesOf(3, 2.5 * GIB));
  assert.deepEqual(row, { name: "herdr plugin copies", ok: true, detail: `3 plugin copies herdr has not freed take 2.5 GB (${PLUGIN})`, fix: FIX, warning: true });
});

test("HEY-87: one left copy of a gibibyte or more warns too, and the same copy a byte under does not", () => {
  const [row] = herdrCopiesChecks(copiesOf(1, GIB));
  assert.deepEqual([row.warning, row.fix, row.detail], [true, FIX, `1 plugin copy herdr has not freed takes 1.0 GB (${PLUGIN})`]);
  assert.equal(herdrCopiesChecks(copiesOf(1, GIB - 1))[0].warning, undefined);
});

test("HEY-87: a size that could not be read leaves the size out: the count alone warns from three, and no size is made up below it", () => {
  assert.equal(herdrCopiesChecks(copiesOf(3, null))[0].detail, `3 plugin copies herdr has not freed (${PLUGIN})`);
  assert.equal(herdrCopiesChecks(copiesOf(3, null))[0].warning, true);
  assert.deepEqual([herdrCopiesChecks(copiesOf(2, null))[0].warning, herdrCopiesChecks(copiesOf(2, null))[0].detail], [undefined, "2 older plugin copies wait for herdr to free them when it next starts"]);
});

test("HEY-87: folders herdr will not free are said in the detail, and raise no warning by themselves", () => {
  const [alone] = herdrCopiesChecks(copiesOf(0, 0, 2));
  assert.deepEqual([alone.ok, alone.warning, alone.fix], [true, undefined, null]);
  assert.equal(alone.detail, "no plugin copy waits for herdr to free it; 2 folders herdr will not free (no .in-use file) are under /h/.config/herdr/plugins/github-installations");
  assert.match(herdrCopiesChecks(copiesOf(0, 0, 1))[0].detail, /; 1 folder herdr will not free \(no \.in-use file\) is under /);
  const [both] = herdrCopiesChecks(copiesOf(3, GIB, 1));
  assert.equal(both.warning, true);
  assert.match(both.detail, /\(devswha\.ovis\); 1 folder herdr will not free/);
});

test("HEY-87: no form of the row carries a repair, so `doctor --fix` never restarts herdr", () => {
  const forms = [copiesOf(0, 0), copiesOf(0, 0, 2), copiesOf(1, MIB), copiesOf(2, null), copiesOf(3, MIB), copiesOf(3, null), copiesOf(1, 5 * GIB), copiesOf(4, GIB, 3)];
  for (const copies of forms) assert.deepEqual(herdrCopiesChecks(copies).map((row) => "repair" in row), [false], JSON.stringify(copies));
});

test("HEY-87: sizes are in binary units: one decimal from a gibibyte, whole mebibytes below it", () => {
  assert.deepEqual([formatBytes(8.1 * GIB), formatBytes(GIB), formatBytes(350 * MIB), formatBytes(MIB), formatBytes(MIB - 1), formatBytes(0)], ["8.1 GB", "1.0 GB", "350 MB", "1 MB", "under 1 MB", "under 1 MB"]);
});
