/** HEY-487: where the memory folders are, and the hosts that get none. */
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { existsSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryEnvironment } from "./environment.ts";
import { installPreload, memoryPlaceOf } from "./place.ts";
import type { MemoryPlaceSeams } from "./place.types.ts";

const TMPFS = 0x01_02_19_94;

/** The place a host whose shared memory reads as `over` says gives, and what was said of it. */
function placeOn(over: Partial<MemoryPlaceSeams> = {}) {
  const root = temporaryDirectory("memory-root-");
  const stateDirectory = temporaryDirectory("memory-state-");
  const said: string[] = [];
  const seams: MemoryPlaceSeams = { root, uid: process.getuid!(), filesystemType: () => TMPFS, access: () => {}, temporaryBase: "/home/a/tmp", accountTemporaryBase: "/home/a/tmp", ...over };
  return { place: memoryPlaceOf({ stateDir: stateDirectory, say: (line) => { said.push(line); }, seams }), said, root: seams.root, stateDirectory };
}

test("HEY-487: a writable tmpfs gets a base of mode 700 for this user, and the preload under the state directory", () => {
  const { place, root, stateDirectory, said } = placeOn();
  assert.equal(place?.base, join(root, `atomaut-${process.getuid!()}`));
  assert.equal(statSync(place!.base).mode & 0o777, 0o700);
  assert.ok(place!.preload.startsWith(join(stateDirectory, "preloads", "memory-folder-")));
  const source = readFileSync(new URL("./preload.ts", import.meta.url), "utf8");
  assert.equal(readFileSync(place!.preload, "utf8"), stripTypeScriptTypes(source));
  assert.deepEqual(said, []);
});

test("HEY-487: with no /dev/shm there is no place and nothing is said; not a tmpfs or not writable is said", () => {
  const absent = placeOn({ root: "/nonexistent-shared-memory" });
  assert.deepEqual([absent.place, absent.said, existsSync(join(absent.stateDirectory, "preloads"))], [undefined, [], false]);
  const drive = placeOn({ filesystemType: () => 0xEF_53 });
  assert.equal(drive.place, undefined);
  assert.match(drive.said[0]!, /is not a tmpfs/);
  const closed = placeOn({ access: () => { throw new Error("EACCES: not writable"); } });
  assert.equal(closed.place, undefined);
  assert.match(closed.said[0]!, /EACCES/);
});

test("HEY-487: a base another user made, or a link in its place, is not used", () => {
  const foreign = placeOn({ uid: process.getuid!() + 1 });
  assert.equal(foreign.place, undefined);
  assert.match(foreign.said[0]!, /is not this user's directory/);
  const root = temporaryDirectory("memory-root-");
  symlinkSync(temporaryDirectory("memory-elsewhere-"), join(root, `atomaut-${process.getuid!()}`));
  assert.equal(placeOn({ root }).place, undefined);
});

test("HEY-487: an update installs beside the preload a live run names, and leaves that one", () => {
  const stateDirectory = temporaryDirectory("memory-state-");
  const source = join(temporaryDirectory("memory-source-"), "preload.cjs");
  writeFileSync(source, "// one\n");
  const first = installPreload(stateDirectory, source);
  assert.equal(installPreload(stateDirectory, source), first);
  writeFileSync(source, "// two\n");
  assert.notEqual(installPreload(stateDirectory, source), first);
  assert.equal(readFileSync(first, "utf8"), "// one\n");
});

const options = (preload: string, nodeOptions: string | undefined) => memoryEnvironment({ place: { base: "/shm", preload }, name: "run-t-x", temporaryDirectory: "/t", nodeOptions }).NODE_OPTIONS;

test("HEY-487: the preload is appended to the session's NODE_OPTIONS once, quoted when its path needs it", () => {
  assert.equal(options("/s/p.cjs", undefined), "--require=/s/p.cjs");
  assert.equal(options("/s/p.cjs", ""), "--require=/s/p.cjs");
  assert.equal(options("/s/p.cjs", "--inspect"), "--inspect --require=/s/p.cjs");
  assert.equal(options("/s/p.cjs", "--inspect --require=/s/p.cjs"), "--inspect --require=/s/p.cjs");
  assert.equal(options('/a b/"p".cjs', undefined), String.raw`--require="/a b/\"p\".cjs"`);
});

test("HEY-487: a board with temporary folders of its own has a base of its own, so its sweep cannot reach the account's", () => {
  const root = temporaryDirectory("memory-root-");
  const own = placeOn({ root }).place!.base;
  const other = placeOn({ root, temporaryBase: "/elsewhere/tmp" }).place!.base;
  assert.equal(own, join(root, `atomaut-${process.getuid!()}`));
  assert.ok(other.startsWith(`${own}-`), other);
});
