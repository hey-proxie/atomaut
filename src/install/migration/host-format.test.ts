import assert from "node:assert/strict";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { installedHome } from "../tool-copy/host-tool.test.support.ts";
import { FORMAT_VERSION, formatOf, HOST_MIGRATIONS, migrateHostFormat } from "./host-format.ts";
import type { HostFormatMove, HostMigration, RanHost } from "./host-format.types.ts";
import { WORK_HOST } from "./host-shapes.test.support.ts";
import { planHostFix } from "./migrate-host.ts";

const NOW = new Date("2026-12-25T10:00:00.000Z");
const HELD = "/t/versions/v0.200.0";

/** A run over a host file of `content`, with `move` replacing what the run is given: whether it wrote nothing, and what it warned. */
async function ran(content: unknown, move: Partial<HostFormatMove> = {}): Promise<RanHost> {
  const host = hostOf(content, move);
  const lines = await host.run();
  return { left: lines.length === 0 && isUntouched(host), warned: host.warned };
}

/** A host file of `content` in a folder of its own, and a run of the migrations on it, with `move` replacing what the run is given. */
function hostOf(content: unknown, move: Partial<HostFormatMove> = {}) {
  const folder = temporaryDirectory("host-format-");
  const path = join(folder, "host.json");
  const text = typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`;
  writeFileSync(path, text);
  const warned: string[] = [];
  const run = () => migrateHostFormat({ hostPath: path, heldRoots: () => [], toolLink: () => null, now: () => NOW, warn: (line) => { warned.push(line); }, ...move });
  const read = () => readFileSync(path, "utf8");
  return { folder, path, text, warned, run, read, files: () => readdirSync(folder).toSorted(compareCodeUnits) };
}

/** Whether the file of `host` is as it was written, with no copy beside it. */
const isUntouched = (host: ReturnType<typeof hostOf>): boolean => host.read() === host.text && host.files().join(",") === "host.json";

test("a file with no number and old keys gets both changes and a kept copy, and a second run writes nothing", async () => {
  const host = hostOf(WORK_HOST);
  const [line = ""] = await host.run();
  const moved = JSON.parse(host.read());
  assert.equal(moved.formatVersion, FORMAT_VERSION);
  assert.equal(moved.tickets.linearKey, undefined);
  assert.deepEqual(moved.tickets.providers.tracker.key, WORK_HOST.tickets.linearKey);
  const [, copy] = host.files();
  assert.equal(copy, "host.json.bak-format-1-2026-12-25T10-00-00-000Z");
  assert.equal(readFileSync(join(host.folder, copy), "utf8"), host.text);
  assert.match(line, /moved .*host\.json to format 3.*bak-format-1/);
  assert.deepEqual(await host.run(), []);
  assert.equal(host.files().length, 2);
});

test("a file with no old key gets the number alone", async () => {
  const host = hostOf({ clones: { app: "/r/app" } });
  await host.run();
  assert.deepEqual(JSON.parse(host.read()), { clones: { app: "/r/app" }, formatVersion: FORMAT_VERSION });
});

test("waits while a run holds a version that cannot read the new form, or one that names no release", async () => {
  const roots = [HELD, "/t/versions/main-1a2b3c4", "/home/a/tools/atomaut"];
  const runs = await Promise.all(roots.map((root) => ran(WORK_HOST, { heldRoots: () => ["/t/versions/v0.468.0", root] })));
  assert.deepEqual(runs.map(({ left }) => left), [true, true, true]);
  for (const [index, { warned }] of runs.entries()) assert.ok(warned[0]?.includes(`waits for the runs on ${roots[index]},`), warned[0]);
});

/** A checkout install's folder, under no `versions/`, whose `package.json` names `version`. */
function checkoutAt(version: string): string {
  const root = temporaryDirectory("host-format-checkout-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ version }));
  return root;
}

test("runs beside a run on a checkout whose package.json names a release that reads the new form", async () => {
  const host = hostOf({}, { heldRoots: () => [checkoutAt("0.300.0")], migrations: [entry(2, "v0.300.0")] });
  await host.run();
  assert.equal(JSON.parse(host.read()).formatVersion, 2);
  assert.deepEqual(host.warned, []);
});

test("waits while a run's checkout is at an older release, and migrates once the checkout moves", async () => {
  const checkout = checkoutAt("0.299.0");
  const host = hostOf({}, { heldRoots: () => [checkout], migrations: [entry(2, "v0.300.0")] });
  assert.deepEqual(await host.run(), []);
  assert.equal(isUntouched(host), true);
  assert.ok(host.warned[0]?.includes(`waits for the runs on ${checkout},`), host.warned[0]);
  writeFileSync(join(checkout, "package.json"), JSON.stringify({ version: "0.300.0" }));
  await host.run();
  assert.equal(JSON.parse(host.read()).formatVersion, 2);
});

test("waits while a run's checkout is at no release or names no version", async () => {
  const unnamed = temporaryDirectory("host-format-checkout-");
  writeFileSync(join(unnamed, "package.json"), "{}");
  const roots = [checkoutAt("0.2.0"), temporaryDirectory("host-format-checkout-"), unnamed];
  const runs = await Promise.all(roots.map((root) => ran(WORK_HOST, { heldRoots: () => [root] })));
  assert.deepEqual(runs.map(({ left }) => left), [true, true, true]);
});

test("runs beside runs on versions that read the new form", async () => {
  const host = hostOf(WORK_HOST, { heldRoots: () => ["/t/versions/v0.263.0", "/t/versions/v0.468.0"] });
  const lines = await host.run();
  assert.equal(lines.length, 1);
});

test("waits when the queue cannot be read", async () => {
  const runs = await Promise.all([() => null, () => { throw new Error("no queue"); }].map((heldRoots) => ran(WORK_HOST, { heldRoots })));
  assert.deepEqual(runs.map(({ left }) => left), [true, true]);
  for (const { warned } of runs) assert.match(warned[0] ?? "", /queue cannot be read/);
});

const entry = (to: number, readableFrom: string): HostMigration => ({ to, says: `entry ${to}`, readableFrom, removes: [], change: async (text) => ({ kind: "changed", text }) });

test("a later entry waits behind one that waits, and the number stops at the last that ran", async () => {
  const host = hostOf({}, { heldRoots: () => [HELD], migrations: [entry(2, "v0.100.0"), entry(3, "v0.300.0"), entry(4, "v0.100.0")] });
  await host.run();
  assert.equal(JSON.parse(host.read()).formatVersion, 2);
  assert.match(host.warned.join("\n"), /format 3/);
});

test("a roll-back leaves a file with a higher number as it is, saying nothing", async () => {
  const host = hostOf({ formatVersion: 99, tickets: { newSetting: 1 } });
  assert.deepEqual(await host.run(), []);
  assert.equal(isUntouched(host), true);
  assert.deepEqual(host.warned, []);
});

test("writes nothing and says why for a file that is refused, is not JSON or has no format number", async () => {
  const refused = { ...WORK_HOST, tickets: { ...WORK_HOST.tickets, max: "x" } };
  const runs = await Promise.all([refused, "{ not json", "[1]", "null", { formatVersion: "two" }, { formatVersion: 0 }].map((content) => ran(content)));
  assert.deepEqual(runs.map(({ left, warned }) => [left, warned.length]), [[true, 1], [true, 1], [true, 1], [true, 1], [true, 1], [true, 1]]);
});

test("writes nothing for a link, and says nothing for a file that is not there", async () => {
  const real = hostOf(WORK_HOST);
  const link = join(real.folder, "link.json");
  symlinkSync(real.path, link);
  const warned: string[] = [];
  const move = { heldRoots: () => [], toolLink: () => null, now: () => NOW, warn: (line: string) => { warned.push(line); } };
  assert.deepEqual(await migrateHostFormat({ ...move, hostPath: link }), []);
  assert.match(warned[0] ?? "", /symbolic link/);
  assert.equal(real.read(), real.text);
  assert.deepEqual(await migrateHostFormat({ ...move, hostPath: join(real.folder, "none.json") }), []);
  assert.equal(warned.length, 1);
});

test("writes nothing when the file changed between the read and the write", async () => {
  let path = "";
  const edits: HostMigration = { to: 2, says: "", readableFrom: "v0.1.0", removes: [], change: async () => { writeFileSync(path, "{\"max\":1}"); return { kind: "unchanged" }; } };
  const host = hostOf({}, { migrations: [edits] });
  path = host.path;
  assert.deepEqual(await host.run(), []);
  assert.equal(host.read(), "{\"max\":1}");
  assert.match(host.warned[0] ?? "", /changed while/);
});

test("the number is 1 when absent, and null when it is not a whole number of 1 or more", () => {
  assert.deepEqual([formatOf({}), formatOf({ formatVersion: 3 }), formatOf({ formatVersion: 1.5 }), formatOf(null)], [1, 3, null, 1]);
});

test("leaves a root `gh` of a file with no `tickets` block where it is, so a bare host does not become a ticket-only one", async () => {
  const bare = { clones: { app: "/r/app" }, gh: { workers: "/g/w", leads: "/g/l", leadsHeader: ["header"], leadsWorkspaces: [{ id: "w", role: "ceo" }] } };
  const host = hostOf(bare);
  await host.run();
  assert.deepEqual(JSON.parse(host.read()), { ...bare, formatVersion: FORMAT_VERSION });
  assert.deepEqual(host.warned, []);
  const fix = await planHostFix(JSON.stringify(bare));
  assert.equal(fix.kind, "nothing");
});

test("a setting this version does not know does not hold back a file with nothing to move", async () => {
  const host = hostOf({ clones: { app: "/r/app" }, tickets: { providers: { reviewer: { provider: "atomic", addedSetting: 1 } } } });
  await host.run();
  assert.equal(JSON.parse(host.read()).formatVersion, FORMAT_VERSION);
  assert.deepEqual(host.warned, []);
});

test("an entry that changes nothing in the file waits for no run", async () => {
  const host = hostOf({ clones: { app: "/r/app" } }, { heldRoots: () => null });
  const lines = await host.run();
  assert.equal(lines.length, 1);
});

test("a file with nothing to move gets the number even in a shape `doctor --fix` refuses", async () => {
  const host = hostOf({ projects: [{ id: "app", checkout: "/p/app" }], clones: { app: "/r/app" } });
  const lines = await host.run();
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(host.read()).formatVersion, FORMAT_VERSION);
});

test("migration 3 moves an old checkout's `tool` to the installed link (HEY-400)", async () => {
  const { checkout, link } = installedHome();
  const host = hostOf({ formatVersion: 2, tool: checkout }, { toolLink: () => link });
  const [line = ""] = await host.run();
  assert.deepEqual(JSON.parse(host.read()), { formatVersion: 3, tool: link });
  assert.match(line, /to format 3: a `tool` outside the installed version is its link/);
  assert.deepEqual(HOST_MIGRATIONS.map(({ to }) => to), [2, 3]);
});
