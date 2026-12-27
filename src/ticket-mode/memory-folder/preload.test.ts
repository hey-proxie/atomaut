/** HEY-487: what the preload moves to memory, and when it keeps to the drive. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { Preload, RoomReads } from "./preload.types.ts";

const { install, movedPrefix, roomRefusal } = createRequire(import.meta.url)("./preload.cjs") as Preload;

const ENVIRONMENT = { ATOMAUT_MEMORY_FOLDER: "/shm/run-t-HEY-1", ATOMAUT_SESSION_TMPDIR: "/tmp/run-t-HEY-1" };
const PROFILE = "/tmp/run-t-HEY-1/playwright_chromiumdev_profile-";
const MOVED = "/shm/run-t-HEY-1/playwright_chromiumdev_profile-";
const GIB = 1024 ** 3;
const ROOMY: RoomReads = { isFolder: () => true, freeShare: () => 0.9, availableBytes: () => 8 * GIB, isFull: () => false };

test("HEY-487: each browser's profile made in the session's TMPDIR is moved", () => {
  for (const browser of ["chromiumdev", "firefoxdev", "webkitdev"]) {
    assert.equal(movedPrefix(`/tmp/run-t-HEY-1/playwright_${browser}_profile-`, ENVIRONMENT), `/shm/run-t-HEY-1/playwright_${browser}_profile-`);
  }
});

test("HEY-487: large files stay on the drive: scratchpad, caches, traces, test folders, another folder's profile", () => {
  const environment = { ...ENVIRONMENT, VITEST: "true" };
  for (const prefix of [
    "/tmp/run-t-HEY-1/claude-1000", "/tmp/run-t-HEY-1/node-compile-cache", "/tmp/run-t-HEY-1/playwright-artifacts-", "/tmp/run-t-HEY-1/git-fixture-",
    "/tmp/run-t-HEY-1/kept/playwright_chromiumdev_profile-", "/tmp/playwright_chromiumdev_profile-", "playwright_chromiumdev_profile-", Buffer.from(PROFILE),
  ]) assert.equal(movedPrefix(prefix, environment), null, String(prefix));
  assert.equal(movedPrefix(PROFILE, { ATOMAUT_SESSION_TMPDIR: ENVIRONMENT.ATOMAUT_SESSION_TMPDIR }), null, "no memory folder");
  assert.equal(movedPrefix(PROFILE, { ATOMAUT_MEMORY_FOLDER: ENVIRONMENT.ATOMAUT_MEMORY_FOLDER }), null, "no session TMPDIR");
});

test("HEY-487: a memory folder that is missing, full or short of room is refused with its sentence", () => {
  const refusal = (over: Partial<RoomReads>) => roomRefusal("/shm/run-t-HEY-1", { ...ROOMY, ...over });
  assert.equal(refusal({}), null);
  assert.equal(refusal({ isFolder: () => false }), "the memory folder is missing");
  assert.equal(refusal({ isFolder: () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); } }), "the memory folder is missing");
  assert.equal(refusal({ isFull: () => true }), "this run's memory folder is over its share of 1 GB");
  assert.equal(refusal({ freeShare: () => 0.24 }), "the memory filesystem has less than 25% free");
  assert.equal(refusal({ freeShare: () => 0.25 }), null);
  assert.equal(refusal({ availableBytes: () => 4 * GIB - 1 }), "the host has less than 4 GB of memory available");
  assert.equal(refusal({ availableBytes: () => 4 * GIB }), null);
});

/** A stand-in `fs` whose mkdtemp functions answer the prefix they were given, and fail for one under `failing`. */
function installed({ failing = "", reads = ROOMY }: { failing?: string; reads?: RoomReads } = {}) {
  const made = (prefix: string): string => {
    if (failing !== "" && prefix.startsWith(failing)) throw new Error("ENOSPC: no space left");
    return `${prefix}x`;
  };
  const target = {
    mkdtempSync: made,
    mkdtempDisposableSync: made,
    mkdtemp: (prefix: string, callback: (error: Error | null, path?: string) => void) => {
      let path: string;
      try { path = made(prefix); } catch (error) { return callback(error as Error); }
      callback(null, path);
    },
    promises: { mkdtemp: async (prefix: string) => made(prefix), mkdtempDisposable: async (prefix: string) => made(prefix) },
  };
  const said: string[] = [];
  install(target, { environment: ENVIRONMENT, reads, say: (line) => said.push(line) });
  return { target, said };
}

/** What each form of mkdtemp makes for `prefix`. */
async function everyForm(target: ReturnType<typeof installed>["target"], prefix: string): Promise<(string | undefined)[]> {
  const called = await new Promise<string | undefined>((resolve) => { target.mkdtemp(prefix, (_error, path) => resolve(path)); });
  return [target.mkdtempSync(prefix), target.mkdtempDisposableSync(prefix), called, await target.promises.mkdtemp(prefix), await target.promises.mkdtempDisposable(prefix)];
}

test("HEY-487: every form of mkdtemp makes a profile in memory and another folder where it was asked", async () => {
  const { target, said } = installed();
  assert.deepEqual(await everyForm(target, PROFILE), Array.from({ length: 5 }, () => `${MOVED}x`));
  assert.deepEqual(await everyForm(target, "/tmp/run-t-HEY-1/other-"), Array.from({ length: 5 }, () => "/tmp/run-t-HEY-1/other-x"));
  assert.deepEqual(said, []);
});

test("HEY-487: a memory folder that fails or has no room means the drive, said once in a process", async () => {
  for (const given of [{ failing: "/shm" }, { reads: { ...ROOMY, freeShare: () => 0 } }, { reads: { ...ROOMY, isFolder: () => { throw new Error("EACCES"); } } }]) {
    const { target, said } = installed(given);
    assert.deepEqual(await everyForm(target, PROFILE), Array.from({ length: 5 }, () => `${PROFILE}x`));
    assert.equal(said.length, 1);
    assert.match(said[0]!, /^atomaut: \/tmp\/run-t-HEY-1\/playwright_chromiumdev_profile- is on the drive, not in memory: (ENOSPC|the memory filesystem|EACCES)/);
  }
});
