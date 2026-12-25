// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the migrations over host files in a temporary folder; the queue and the clock are stand-ins and no program is started
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { FORMAT_VERSION, formatOf, migrateHostFormat, type HostFormatMove, type HostMigration } from "./host-format.ts";
import { WORK_HOST } from "./host-shapes.test.support.ts";

const NOW = new Date("2026-12-25T10:00:00.000Z");
const HELD = "/t/versions/v0.200.0";

/** A host file of `content` in a folder of its own, and a run of the migrations on it. */
function hostOf(content: unknown, move: Partial<HostFormatMove> = {}) {
  const folder = tmpDir("host-format-");
  const path = join(folder, "host.json");
  const text = typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`;
  writeFileSync(path, text);
  const warned: string[] = [];
  const run = () => migrateHostFormat({ hostPath: path, heldRoots: () => [], now: () => NOW, warn: (line) => warned.push(line), ...move });
  const read = () => readFileSync(path, "utf8");
  return { folder, path, text, warned, run, read, files: () => readdirSync(folder).sort() };
}

const untouched = (host: ReturnType<typeof hostOf>) => {
  assert.equal(host.read(), host.text);
  assert.deepEqual(host.files(), ["host.json"]);
};

test("a file with no number and old keys gets both changes and a kept copy, and a second run writes nothing", async () => {
  const host = hostOf(WORK_HOST);
  const [line] = await host.run();
  const moved = JSON.parse(host.read());
  assert.equal(moved.formatVersion, FORMAT_VERSION);
  assert.equal(moved.tickets.linearKey, undefined);
  assert.deepEqual(moved.tickets.providers.tracker.key, WORK_HOST.tickets.linearKey);
  const [, copy] = host.files();
  assert.equal(copy, "host.json.bak-format-1-2026-12-25T10-00-00-000Z");
  assert.equal(readFileSync(join(host.folder, copy), "utf8"), host.text);
  assert.match(line ?? "", /moved .*host\.json to format 2.*bak-format-1/);
  assert.deepEqual(await host.run(), []);
  assert.equal(host.files().length, 2);
});

test("a file with no old key gets the number alone", async () => {
  const host = hostOf({ clones: { app: "/r/app" } });
  await host.run();
  assert.deepEqual(JSON.parse(host.read()), { clones: { app: "/r/app" }, formatVersion: FORMAT_VERSION });
});

test("waits while a run holds a version that cannot read the new form, or one that names no release", async () => {
  for (const root of [HELD, "/t/versions/main-1a2b3c4", "/home/a/tools/atomaut"]) {
    const host = hostOf(WORK_HOST, { heldRoots: () => ["/t/versions/v0.468.0", root] });
    assert.deepEqual(await host.run(), []);
    untouched(host);
    assert.ok(host.warned[0]?.includes(`waits for the runs on ${root},`), host.warned[0]);
  }
});

test("runs beside runs on versions that read the new form", async () => {
  const host = hostOf(WORK_HOST, { heldRoots: () => ["/t/versions/v0.263.0", "/t/versions/v0.468.0"] });
  assert.equal((await host.run()).length, 1);
});

test("waits when the queue cannot be read", async () => {
  for (const heldRoots of [() => null, () => { throw new Error("no queue"); }]) {
    const host = hostOf(WORK_HOST, { heldRoots });
    assert.deepEqual(await host.run(), []);
    untouched(host);
    assert.match(host.warned[0] ?? "", /queue cannot be read/);
  }
});

test("a later entry waits behind one that waits, and the number stops at the last that ran", async () => {
  const entry = (to: number, readableFrom: string): HostMigration => ({ to, says: `entry ${to}`, readableFrom, removes: [], change: async () => ({ kind: "unchanged" }) });
  const host = hostOf({}, { heldRoots: () => [HELD], migrations: [entry(2, "v0.100.0"), entry(3, "v0.300.0"), entry(4, "v0.100.0")] });
  await host.run();
  assert.equal(JSON.parse(host.read()).formatVersion, 2);
  assert.match(host.warned.join(), /format 3/);
});

test("a roll-back leaves a file with a higher number as it is, saying nothing", async () => {
  const host = hostOf({ formatVersion: 99, tickets: { newSetting: 1 } });
  assert.deepEqual(await host.run(), []);
  untouched(host);
  assert.deepEqual(host.warned, []);
});

test("writes nothing and says why for a file that is refused, is not JSON or has no format number", async () => {
  const refused = { ...WORK_HOST, tickets: { ...WORK_HOST.tickets, max: "x" } };
  for (const content of [refused, "{ not json", { formatVersion: "two" }, { formatVersion: 0 }]) {
    const host = hostOf(content);
    assert.deepEqual(await host.run(), []);
    untouched(host);
    assert.equal(host.warned.length, 1, JSON.stringify(content));
  }
});

test("writes nothing for a link, and says nothing for a file that is not there", async () => {
  const real = hostOf(WORK_HOST);
  const link = join(real.folder, "link.json");
  symlinkSync(real.path, link);
  const warned: string[] = [];
  const move = { heldRoots: () => [], now: () => NOW, warn: (line: string) => warned.push(line) };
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

test("moves a root `gh` of a file with no `tickets` block", async () => {
  const gh = { workers: "/g/w", leads: "/g/l", leadsHeader: ["header"], leadsWorkspaces: [{ id: "w", role: "ceo" }] };
  const host = hostOf({ clones: { app: "/r/app" }, gh });
  assert.equal((await host.run()).length, 1);
  assert.deepEqual(JSON.parse(host.read()).tickets.providers.codeHost, { provider: "github", gh });
});
