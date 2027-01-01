/** HEY-487: where the memory folders are, and the hosts that get none. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryEnvironment } from "./environment.ts";
import { accountMemoryBase, installPreload, liveMemoryPlaceSeams, memoryPlaceOf } from "./place.ts";
import type { MemoryPlaceSeams } from "./place.types.ts";
import type { Preload } from "./preload.types.ts";

const TMPFS = 0x01_02_19_94;

/** The place a host whose shared memory reads as `over` says gives, and what was said of it. */
function placeOn(over: Partial<MemoryPlaceSeams> = {}) {
  const root = temporaryDirectory("memory-root-");
  const stateDirectory = temporaryDirectory("memory-state-");
  const said: string[] = [];
  const seams: MemoryPlaceSeams = { root, uid: userInfo().uid, filesystemType: () => TMPFS, access: () => {}, temporaryBase: "/home/a/tmp", accountTemporaryBase: "/home/a/tmp", ...over };
  return { place: memoryPlaceOf({ stateDir: stateDirectory, say: (line) => { said.push(line); }, seams }), said, root: seams.root, stateDirectory };
}

test("HEY-487: a writable tmpfs gets a base of mode 700 for this user, and the preload under the state directory", () => {
  const { place, root, stateDirectory, said } = placeOn();
  assert.equal(place?.base, join(root, `atomaut-${userInfo().uid}`));
  assert.equal(statSync(place.base).mode & 0o777, 0o700);
  assert.ok(place.preload.startsWith(join(stateDirectory, "preloads", "memory-folder-")));
  const folder = dirname(place.preload);
  const { movedPrefix } = createRequire(import.meta.url)(place.preload) as Preload;
  assert.equal(movedPrefix("/tmp/t/playwright_chromiumdev_profile-", { ATOMAUT_MEMORY_FOLDER: "/shm/t", ATOMAUT_SESSION_TMPDIR: "/tmp/t" }), "/shm/t/playwright_chromiumdev_profile-", "Node loads what was installed, with the two files it requires, and it plans a folder's move");
  assert.deepEqual([readdirSync(folder), readdirSync(join(folder, "preload"))].map((names) => names.toSorted(compareCodeUnits)), [["preload", "preload.cjs"], ["folder-plan.cjs", "links.cjs"]], "nothing is left of the writing");
  assert.deepEqual(said, []);
});

test("HEY-487: with no /dev/shm there is no place and nothing is said; not a tmpfs or not writable is said", () => {
  const absent = placeOn({ root: "/nonexistent-shared-memory" });
  assert.deepEqual([absent.place, absent.said, existsSync(join(absent.stateDirectory, "preloads"))], [undefined, [], false]);
  const drive = placeOn({ filesystemType: () => 0xEF_53 });
  assert.equal(drive.place, undefined);
  assert.match(drive.said[0], /is not a tmpfs/);
  const closed = placeOn({ access: () => { throw new Error("EACCES: not writable"); } });
  assert.equal(closed.place, undefined);
  assert.match(closed.said[0], /EACCES/);
});

test("HEY-487: a base another user made, or a link in its place, is not used", () => {
  const foreign = placeOn({ uid: userInfo().uid + 1 });
  assert.equal(foreign.place, undefined);
  assert.match(foreign.said[0], /is not this user's directory/);
  const root = temporaryDirectory("memory-root-");
  symlinkSync(temporaryDirectory("memory-elsewhere-"), join(root, `atomaut-${userInfo().uid}`));
  assert.equal(placeOn({ root }).place, undefined);
});

test("HEY-487: an update installs beside the preload a live run names, and leaves that one", () => {
  const stateDirectory = temporaryDirectory("memory-state-");
  const sources = temporaryDirectory("memory-source-");
  mkdirSync(join(sources, "preload"));
  for (const file of ["preload.ts", "preload/folder-plan.ts", "preload/links.ts"]) writeFileSync(join(sources, file), "// one\n");
  const first = installPreload(stateDirectory, sources);
  assert.equal(installPreload(stateDirectory, sources), first);
  writeFileSync(join(sources, "preload/links.ts"), "// two\n");
  const second = installPreload(stateDirectory, sources);
  assert.notEqual(second, first, "a change of any of the files is another preload");
  assert.deepEqual([first, second].map((preload) => readFileSync(join(dirname(preload), "preload/links.cjs"), "utf8")), ["// one\n", "// two\n"]);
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
  const own = present(placeOn({ root }).place, "the memory folder place of the default board").base;
  const other = present(placeOn({ root, temporaryBase: "/elsewhere/tmp" }).place, "the memory folder place of the board elsewhere").base;
  assert.equal(own, join(root, `atomaut-${userInfo().uid}`));
  assert.ok(other.startsWith(`${own}-`), other);
});

test("HEY-487: this machine's reads are /dev/shm, this user and the two temporary bases", () => {
  const seams = liveMemoryPlaceSeams();
  assert.deepEqual([seams.root, seams.uid], ["/dev/shm", userInfo().uid]);
  assert.ok(seams.temporaryBase.length > 0 && seams.accountTemporaryBase.length > 0);
  assert.equal(seams.filesystemType("/proc"), 0x9F_A0);
  seams.access(temporaryDirectory("memory-access-"));
  assert.throws(() => seams.access("/nonexistent-folder"), /ENOENT/);
});

test("HEY-487: a refusal is one line, another board's base carries 8 hex digits, and an installed preload is not written again", () => {
  const closed = placeOn({ access: () => { throw new Error("EACCES: first\nsecond"); } });
  assert.match(closed.said[0], /EACCES: first$/);
  const other = placeOn({ temporaryBase: "/elsewhere/tmp" });
  assert.match(present(other.place, "the memory folder place of a rootless board").base, /\/atomaut-\d+-[0-9a-f]{8}$/);
  assert.match(present(other.place, "the memory folder place of a rootless board").preload, /\/memory-folder-[0-9a-f]{16}\/preload\.cjs$/);
  writeFileSync(present(other.place, "the memory folder place of a rootless board").preload, "kept");
  assert.equal(installPreload(other.stateDirectory), present(other.place, "the memory folder place of a rootless board").preload);
  assert.equal(readFileSync(present(other.place, "the memory folder place of a rootless board").preload, "utf8"), "kept");
});

test("HEY-487: the account's memory base is named by its user id under /dev/shm", () => {
  assert.equal(accountMemoryBase(), `/dev/shm/atomaut-${userInfo().uid}`);
  assert.equal(accountMemoryBase(7, "/shm"), "/shm/atomaut-7");
});

test("a preload whose writing was cut short is written again: the file Node loads is the last", () => {
  const stateDirectory = temporaryDirectory("memory-state-");
  const preload = installPreload(stateDirectory);
  const required = join(dirname(preload), "preload/links.cjs");
  const whole = readFileSync(required, "utf8");
  rmSync(preload);
  rmSync(required);
  assert.equal(installPreload(stateDirectory), preload);
  assert.deepEqual([existsSync(preload), readFileSync(required, "utf8")], [true, whole]);
  assert.ok(statSync(preload).mtimeMs >= statSync(required).mtimeMs);
});
