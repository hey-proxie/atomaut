/** HEY-487: what the preload moves to memory, and when it keeps to the drive. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { after, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { installPreload } from "./place.ts";
import type { Act, ActLater, Answered, DisposableFolder, LinkCalls, MadeCallback, MakeNow, Preload, RoomReads, StandInGiven } from "./preload.types.ts";

const state = temporaryDirectory("memory-preload-state-");
after(() => rmSync(state, { recursive: true, force: true }));
const { install, movedPrefix, roomRefusal } = createRequire(import.meta.url)(installPreload(state)) as Preload;

const ENVIRONMENT = { ATOMAUT_MEMORY_FOLDER: "/shm/run-t-HEY-1", ATOMAUT_SESSION_TMPDIR: "/tmp/run-t-HEY-1" };
const PROFILE = "/tmp/run-t-HEY-1/playwright_chromiumdev_profile-";
const MOVED = "/shm/run-t-HEY-1/playwright_chromiumdev_profile-";
const GIB = 1024 ** 3;
const OPTIONS = { encoding: "utf8" };
const ROOMY: RoomReads = { isFolder: () => true, freeShare: () => 0.9, availableBytes: () => 8 * GIB, isFull: () => false };

test("HEY-487: each browser's profile made in the session's TMPDIR is moved", () => {
  for (const browser of ["chromiumdev", "firefoxdev", "webkitdev"]) {
    assert.equal(movedPrefix(`/tmp/run-t-HEY-1/playwright_${browser}_profile-`, ENVIRONMENT), `/shm/run-t-HEY-1/playwright_${browser}_profile-`);
  }
});

test("HEY-487: each test runner's folders are moved, and without one they stay on the drive", () => {
  const fixture = "/tmp/run-t-HEY-1/git-fixture-";
  for (const mark of ["VITEST", "RSTEST", "JEST_WORKER_ID", "NODE_TEST_CONTEXT", "TEST_WORKER_INDEX"]) {
    assert.equal(movedPrefix(fixture, { ...ENVIRONMENT, [mark]: "1" }), "/shm/run-t-HEY-1/git-fixture-", mark);
  }
  assert.equal(movedPrefix(fixture, ENVIRONMENT), null);
});

test("HEY-487: under a test runner, traces and what is made outside the session's TMPDIR stay on the drive", () => {
  const environment = { ...ENVIRONMENT, VITEST: "true" };
  for (const prefix of ["/tmp/run-t-HEY-1/playwright-artifacts-", "/tmp/run-t-HEY-1/kept/git-fixture-", "/tmp/git-fixture-"]) assert.equal(movedPrefix(prefix, environment), null, prefix);
});

test("HEY-487: large files stay on the drive: scratchpad, caches, traces, another folder's profile", () => {
  const environment = ENVIRONMENT;
  for (const prefix of [
    "/tmp/run-t-HEY-1/claude-1000", "/tmp/run-t-HEY-1/node-compile-cache", "/tmp/run-t-HEY-1/playwright-artifacts-", "/tmp/run-t-HEY-1/git-fixture-", "/tmp/run-t-HEY-1/review-eval-",
    "/tmp/run-t-HEY-1/kept/playwright_chromiumdev_profile-", "/tmp/playwright_chromiumdev_profile-", "playwright_chromiumdev_profile-", Buffer.from(PROFILE),
  ]) assert.equal(movedPrefix(prefix, environment), null, String(prefix));
  assert.equal(movedPrefix(PROFILE, { ATOMAUT_SESSION_TMPDIR: ENVIRONMENT.ATOMAUT_SESSION_TMPDIR }), null, "no memory folder");
  assert.equal(movedPrefix(PROFILE, { ATOMAUT_MEMORY_FOLDER: ENVIRONMENT.ATOMAUT_MEMORY_FOLDER }), null, "no session TMPDIR");
});

const refusal = (over: Partial<RoomReads>) => roomRefusal("/shm/run-t-HEY-1", { ...ROOMY, ...over });

test("HEY-487: a memory folder that is missing, full or short of room is refused with its sentence", () => {
  assert.equal(refusal({}), null);
  assert.equal(refusal({ isFolder: () => false }), "the memory folder is missing");
  assert.equal(refusal({ isFolder: () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); } }), "the memory folder is missing");
  assert.equal(refusal({ isFull: () => true }), "this run's memory folder is over its share of 1 GB");
  assert.equal(refusal({ freeShare: () => 0.24 }), "the memory filesystem has less than 25% free");
  assert.equal(refusal({ freeShare: () => 0.25 }), null);
  assert.equal(refusal({ availableBytes: () => 4 * GIB - 1 }), "the host has less than 4 GB of memory available");
  assert.equal(refusal({ availableBytes: () => 4 * GIB }), null);
});

/** Every form falls back to the drive for a stand-in set up as `given`, and says so once. */
async function assertKeptOnDrive(given: StandInGiven): Promise<void> {
  const { target, said } = installed(given);
  assert.deepEqual(await everyForm(target, PROFILE), Array.from({ length: 5 }, () => `${PROFILE}x`));
  assert.equal(said.length, 1);
  assert.match(said[0]!, /^atomaut: \/tmp\/run-t-HEY-1\/playwright_chromiumdev_profile- is on the drive, not in memory: (ENOSPC|the memory filesystem|EACCES)/);
}

/** What each form of mkdtemp of `target` makes for `prefix`. */
async function everyForm(target: ReturnType<typeof installed>["target"], prefix: string): Promise<(string | undefined)[]> {
  const called = await new Promise<string | undefined>((resolve) => { target.mkdtemp(prefix, (_error, path) => resolve(path)); });
  return [target.mkdtempSync(prefix), target.mkdtempDisposableSync(prefix), called, await target.promises.mkdtemp(prefix), await target.promises.mkdtempDisposable(prefix)];
}

/** A stand-in `fs` whose mkdtemp functions answer the prefix they were given, and fail for one under `failing`; `reads` is what the preload sees of the host, and `links` what it links with. */
function installed({ failing = "", reads = ROOMY, links = linking().links }: StandInGiven = {}) {
  const made = (prefix: string): string => {
    if (failing !== "" && prefix.startsWith(failing)) throw new Error("ENOSPC: no space left");
    return `${prefix}x`;
  };
  const target = {
    mkdtempSync: made,
    mkdtempDisposableSync: made,
    mkdtemp: (prefix: string, callback: MadeCallback) => { answer(() => made(prefix), callback); },
    promises: { mkdtemp: async (prefix: string) => made(prefix), mkdtempDisposable: async (prefix: string) => made(prefix) },
  };
  const said: string[] = [];
  install(target, { environment: ENVIRONMENT, reads, links, say: (line) => { said.push(line); } });
  return { target, said };
}

/** Link calls that make nothing and note what they were asked; `failing` names those that fail. */
function linking(failing: readonly string[] = []) {
  const asked: string[] = [];
  const now = (name: string, ...given: string[]) => {
    asked.push([name, ...given].join(" "));
    if (failing.includes(name)) throw new Error(`EEXIST: ${name}`);
  };
  const later = (name: string) => async (...given: string[]) => now(name, ...given);
  const called = (name: string) => (...given: unknown[]) => { answer(() => { now(name, ...(given.slice(0, -1) as string[])); return ""; }, given.at(-1) as MadeCallback); };
  const links = {
    symlinkSync: (to: string, at: string) => now("symlink", to, at), symlink: called("symlink"),
    rmdirSync: (folder: string) => now("rmdir", folder), rmdir: called("rmdir"), unlinkSync: (at: string) => now("unlink", at),
    promises: { symlink: later("symlink"), rmdir: later("rmdir"), unlink: later("unlink") },
  } as unknown as LinkCalls;
  return { links, asked };
}

/** Calls `callback` with what `make` answers, or with what it throws. */
function answer(make: MakeNow, callback: MadeCallback): void {
  try {
    callback(null, make());
  } catch (error) {
    callback(error as Error);
  }
}

test("HEY-487: every form of mkdtemp makes a profile in memory and another folder where it was asked", async () => {
  const { target, said } = installed();
  assert.deepEqual(await everyForm(target, PROFILE), Array.from({ length: 5 }, () => `${MOVED}x`));
  assert.deepEqual(await everyForm(target, "/tmp/run-t-HEY-1/other-"), Array.from({ length: 5 }, () => "/tmp/run-t-HEY-1/other-x"));
  assert.deepEqual(said, []);
});

test("HEY-487: a memory folder that fails or has no room means the drive, said once in a process", async () => {
  await assertKeptOnDrive({ failing: "/shm" });
  await assertKeptOnDrive({ reads: { ...ROOMY, freeShare: () => 0 } });
  await assertKeptOnDrive({ reads: { ...ROOMY, isFolder: () => { throw new Error("EACCES"); } } });
});

test("HEY-487: an old Node with no fs.promises still has its other forms moved", () => {
  const target = { mkdtempSync: (prefix: string) => `${prefix}x` };
  install(target, { environment: ENVIRONMENT, reads: ROOMY, links: linking().links, say: () => {} });
  assert.equal(target.mkdtempSync(PROFILE), `${MOVED}x`);
});

/** A callback form of mkdtemp that fails under `failing`, asked once with options: what reached it, and what was said. */
function askedWithOptions(failing: string) {
  const asked: unknown[][] = [];
  const target = {
    mkdtemp: (...given: unknown[]) => {
      asked.push(given.slice(0, -1));
      (given.at(-1) as MadeCallback)(failing !== "" && String(given[0]).startsWith(failing) ? new Error("ENOSPC") : null, "made");
    },
  };
  const said: string[] = [];
  install(target, { environment: ENVIRONMENT, reads: ROOMY, links: linking().links, say: (line) => { said.push(line); } });
  target.mkdtemp(PROFILE, OPTIONS, () => {});
  return { asked, said };
}

test("HEY-487: the callback form hands the caller's options on, to memory and to the drive", () => {
  assert.deepEqual(askedWithOptions(""), { asked: [[MOVED, OPTIONS]], said: [] });
  const fallen = askedWithOptions("/shm");
  assert.deepEqual(fallen.asked, [[MOVED, OPTIONS], [PROFILE, OPTIONS]]);
  assert.match(fallen.said[0]!, /ENOSPC$/);
});

test("HEY-487: the sentence of a fall back ends with the error's message, in every form", async () => {
  const error = /: ENOSPC: no space left$/;
  const promised = installed({ failing: "/shm" });
  await promised.target.promises.mkdtemp(PROFILE);
  assert.match(promised.said[0]!, error);
  const now = installed({ failing: "/shm" });
  now.target.mkdtempSync(PROFILE);
  assert.match(now.said[0]!, error);
});

test("HEY-487: a folder that is not moved is made without a word, however short the room", () => {
  const { target, said } = installed({ reads: { ...ROOMY, freeShare: () => 0 } });
  assert.equal(target.mkdtempSync("/tmp/run-t-HEY-1/kept-"), "/tmp/run-t-HEY-1/kept-x");
  assert.deepEqual(said, []);
});

const AT = "/tmp/run-t-HEY-1/playwright_chromiumdev_profile-x";
const TO = "/shm/run-t-HEY-1/playwright_chromiumdev_profile-x";

test("HEY-494: every form links what it made in memory under TMPDIR, and a folder left on the drive has no link", async () => {
  const { links, asked } = linking();
  const { target } = installed({ links });
  await everyForm(target, PROFILE);
  assert.deepEqual(asked, Array.from({ length: 5 }, () => `symlink ${TO} ${AT}`));
  asked.length = 0;
  await everyForm(target, "/tmp/run-t-HEY-1/other-");
  assert.deepEqual(asked, []);
});

test("HEY-494: a link that cannot be made means the drive, with the memory folder removed and the reason said once", async () => {
  const { links, asked } = linking(["symlink"]);
  const { target, said } = installed({ links });
  assert.deepEqual(await everyForm(target, PROFILE), Array.from({ length: 5 }, () => `${PROFILE}x`));
  assert.deepEqual(asked, Array.from({ length: 5 }, () => [`symlink ${TO} ${AT}`, `rmdir ${TO}`]).flat());
  assert.deepEqual(said, [`atomaut: ${PROFILE} is on the drive, not in memory: EEXIST: symlink`]);
});

test("HEY-494: an empty memory folder that will not go still leaves the drive", async () => {
  const { links } = linking(["symlink", "rmdir"]);
  const { target, said } = installed({ links });
  assert.deepEqual(await everyForm(target, PROFILE), Array.from({ length: 5 }, () => `${PROFILE}x`));
  assert.match(said[0]!, /EEXIST: symlink$/);
});

test("HEY-494: an answer that is a Buffer is linked by its text, and one that is no path in the memory folder is answered as it is, unlinked", async () => {
  const { links, asked } = linking();
  const answers = [Buffer.from(TO), Buffer.from(TO).toString("hex"), "/shm/run-t-HEY-1/kept/x"];
  for (const given of answers) assert.deepEqual(await answeredBy(given, links), { answered: [given, given], said: [] });
  assert.deepEqual(asked, [`symlink ${TO} ${AT}`, `symlink ${TO} ${AT}`]);
});

/** What the wrapped mkdtempSync and promises.mkdtemp, linking with `links`, answer for a profile when the functions they wrap answer `given`, and what is said. */
async function answeredBy(given: string | Buffer, links: LinkCalls): Promise<Answered> {
  const target = { mkdtempSync: (_prefix: string) => given, promises: { mkdtemp: async (_prefix: string) => given } };
  const said: string[] = [];
  install(target, { environment: ENVIRONMENT, reads: ROOMY, links, say: (line) => { said.push(line); } });
  return { answered: [target.mkdtempSync(PROFILE), await target.promises.mkdtemp(PROFILE)], said };
}

test("HEY-494: a disposable's remove and its dispose symbol each remove the folder and then the link", async () => {
  const { links, asked } = linking();
  const { sync, later } = disposables(links, () => { asked.push("removed"); });
  const made = [sync.mkdtempDisposableSync(PROFILE), await later.mkdtempDisposable(PROFILE)] as const;
  asked.length = 0;
  made[0].remove();
  made[0][Symbol.dispose]();
  await made[1].remove();
  await made[1][Symbol.asyncDispose]();
  assert.deepEqual(asked, Array.from({ length: 4 }, () => ["removed", `unlink ${AT}`]).flat());
});

test("HEY-494: a disposable's folder that will not go reaches the caller and keeps its link", async () => {
  const kept = linking();
  const stuck = disposables(kept.links, () => { throw new Error("EBUSY"); });
  const made = [stuck.sync.mkdtempDisposableSync(PROFILE), await stuck.later.mkdtempDisposable(PROFILE)] as const;
  kept.asked.length = 0;
  assert.throws(() => made[0].remove(), /EBUSY/);
  await assert.rejects(async () => made[1].remove(), /EBUSY/);
  assert.deepEqual(kept.asked, []);
});

test("HEY-494: a disposable's link that will not go is left, and the caller hears nothing of it", async () => {
  const removable = disposables(linking(["unlink"]).links, () => {});
  const other = await removable.later.mkdtempDisposable(PROFILE);
  removable.sync.mkdtempDisposableSync(PROFILE).remove();
  await assert.doesNotReject(async () => other.remove());
});

/** Stand-in disposable forms, linking with `links`, whose folders are removed by `removeFolder`. */
function disposables(links: LinkCalls, removeFolder: Act) {
  const sync = { mkdtempDisposableSync: (_prefix: string) => ({ path: TO, remove: removeFolder }) as unknown as DisposableFolder };
  const later = { mkdtempDisposable: async (_prefix: string) => ({ path: TO, remove: async () => removeFolder() }) as unknown as DisposableFolder };
  const target = { ...sync, promises: later };
  install(target, { environment: ENVIRONMENT, reads: ROOMY, links, say: () => {} });
  return { sync: target, later };
}

test("HEY-494: the callback form still answers when the program has faked process.nextTick", async () => {
  const { target } = installed();
  const answered = await whileNextTickIsFaked(() => new Promise((resolve) => { target.mkdtemp(PROFILE, (_error, path) => resolve(path)); }));
  assert.equal(answered, `${MOVED}x`);
});

/** What `act` answers while `process.nextTick` calls nothing. */
async function whileNextTickIsFaked(act: ActLater): Promise<unknown> {
  const { nextTick } = process;
  process.nextTick = () => {};
  const answered = await act();
  process.nextTick = nextTick;
  return answered;
}
