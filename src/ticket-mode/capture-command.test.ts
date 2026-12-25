// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the children, the browser, the ports and the pairing are stand-ins; the throwaway directory, host file and output are real, in temporary folders
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { chromiumProblems, type ChromiumReport } from "../install/programs/chromium.ts";
import { boardKey, boardKeyPath } from "./remote-access/board-key.ts";
import { CaptureRefusal } from "./ui-server/capture.ts";
import { type CaptureDeps, type CaptureRequest, type Running, type Shot, captureFile, captureRoute, checkoutAround, copyQueue } from "./capture-command.ts";
import { emptyQueue, loadQueue } from "./queue-store/queue.ts";
import { openQueueFiles } from "./queue-store/files.ts";

const READY: ChromiumReport = {
  builds: [{ build: "chromium", binary: "/cache/chromium/chrome", missing: [] }, { build: "chromium-headless-shell", binary: "/cache/shell/chrome-headless-shell", missing: [] }],
  unchecked: null,
};

/** A child that runs until it is stopped, and says `stderr`. `exited` makes it report that it has exited already. */
type Child = Running & { stopped: boolean };

/** The board the throwaway UI is: it answers a pairing code to the key, and a session cookie to the code. */
const board: typeof fetch = (async (url: string | URL | Request) => {
  const path = new URL(String(url)).pathname;
  if (path === "/api/pair-code") return Response.json({ code: "ABCD-1234", minutes: 10 }, { status: 200 });
  if (path === "/pair") return Response.json({ paired: true }, { status: 200, headers: { "set-cookie": "ticket_session=session-1; HttpOnly; Path=/" } });
  return new Response("", { status: 404 });
}) as typeof fetch;

type Spawned = { file: string; args: string[]; env: Record<string, string> };
type Harness = Readonly<{ deps: CaptureDeps; dir: string; outDir: string; spawned: Spawned[]; children: Child[]; shots: Shot[]; copies: [string, string][]; hosts: string[]; request: CaptureRequest }>;

/** Asserts that a capture by the `running` checkout, asked for from `working`, writes the file and names `running`. */
async function assertCaptures(running: string, working: string | null): Promise<void> {
  const notes: string[] = [];
  const rig = harness({ checkout: running, workingCheckout: () => working, note: (line) => notes.push(line) });
  assert.equal(await captureRoute(rig.request, rig.deps), join(rig.outDir, "settings-1280x800.png"));
  assert.deepEqual(notes, [`captured the board of ${running}`]);
}

/**
 * The capture's dependencies. The throwaway directory is a fresh temporary folder, which the capture removes; the board's key is written where the UI would
 * write it, so the pairing reads it. `start` makes each child, and `over` replaces any dependency.
 * The host file is removed when the capture ends, so `spawn` keeps the instance's copy when the instance starts.
 *
 * @param over the dependencies to replace, each by its name
 * @param start makes each child the capture starts
 */
function harness(over: Partial<CaptureDeps> = {}, start: () => Child = () => childThat()): Harness {
  const dir = tmpDir("capture-tmp-");
  const outDir = tmpDir("capture-out-");
  const spawned: Spawned[] = [];
  const children: Child[] = [];
  const shots: Shot[] = [];
  const copies: [string, string][] = [];
  const hosts: string[] = [];
  let port = 47900;
  let clock = 0;
  const dependencies: CaptureDeps = {
    checkout: "/work/agent-org",
    workingCheckout: () => null,
    note: () => {},
    env: { HOME: "/home/me", PATH: "/usr/bin:/bin" },
    chromium: () => READY,
    build: () => "/work/agent-org/ui/dist",
    tmp: () => dir,
    freePort: async () => { port += 1; return port; },
    spawn: (file, commandArguments, environment) => {
      spawned.push({ file, args: commandArguments, env: environment });
      if (commandArguments.includes("ticket:serve")) hosts.push(readFileSync(environment.ATOMAUT_HOST, "utf8"));
      if (commandArguments.includes("ticket:ui")) boardKey(boardKeyPath(join(dir, "state")));
      const running = start();
      children.push(running);
      return running;
    },
    listening: async () => true,
    request: board,
    shoot: async (shot) => {
      shots.push(shot);
      writeFileSync(shot.path, "png");
    },
    copyQueue: (from, to) => copies.push([from, to]),
    remove: (path) => rmSync(path, { recursive: true, force: true }),
    now: () => { clock += 1; return clock; },
    sleep: async () => {},
    ...over,
  };
  return { deps: dependencies, dir, outDir, spawned, children, shots, copies, hosts, request: { route: "/settings", size: { width: 1280, height: 800 }, out: outDir, queue: null } };
}

function childThat(stderr = "", { exited = false }: { exited?: boolean } = {}): Child {
  let done = exited;
  const running: Child = { stopped: false, exited: () => done, stderr: () => stderr, kill: () => { done = true; }, stop: async () => { running.stopped = true; done = true; } };
  return running;
}

test("a capture refuses before anything starts when a Chromium build is missing, and names the command", async () => {
  const missing: ChromiumReport = { builds: [{ build: "chromium", binary: null, missing: [] }, READY.builds[1]], unchecked: null };
  const rig = harness({ chromium: () => missing });
  await assert.rejects(captureRoute(rig.request, rig.deps), (error: Error) => error instanceof CaptureRefusal && error.message === chromiumProblems(missing).join("\n"));
  assert.equal(rig.spawned.length, 0, "no child starts");
  assert.equal(existsSync(rig.dir), true, "nothing was made, so nothing needed removing");
});

test("A11-202: a capture refuses before anything starts when the checkout has no UI build, and names the command that makes it", async () => {
  const rig = harness({ build: () => null });
  await assert.rejects(captureRoute(rig.request, rig.deps), (error: Error) => error instanceof CaptureRefusal && /no board UI build/.test(error.message) && /pnpm ui:build/.test(error.message));
  assert.equal(rig.spawned.length, 0, "no child starts");
});

function assertThrowawayStart(call: Spawned, dir: string): void {
  assert.equal(call.file, process.execPath);
  assert.equal(call.args[0], "/work/agent-org/src/bin.ts", "the checkout the command runs from");
  assert.equal(call.env.XDG_CONFIG_HOME, join(dir, "xdg"), "no real connections file is read");
  assert.equal(call.env.ATOMAUT_HOST, join(dir, "host.json"), "the throwaway host file");
  assert.equal(call.env.PATH, `${join(dir, "stub")}:/usr/bin:/bin`, "the stub herdr is first, and the rest of PATH is kept");
  assert.equal(call.env.HOME, "/home/me", "the rest of the environment is kept");
}

test("a capture starts the throwaway instance and board, pairs, shoots the route at the size, and writes the file named for it", async () => {
  const rig = harness();
  const written = await captureRoute(rig.request, rig.deps);
  assert.equal(written, join(rig.outDir, "settings-1280x800.png"));
  assert.equal(readFileSync(written, "utf8"), "png");
  assert.deepEqual(rig.spawned.map((call) => call.args.slice(1)), [["ticket:serve"], ["ticket:ui", "--no-open"]]);
  for (const call of rig.spawned) {
    assertThrowawayStart(call, rig.dir);
  }
  assert.equal(rig.shots.length, 1);
  const [shot] = rig.shots;
  assert.equal(shot.url, `http://127.0.0.1:${shot.origin.split(":", 3)[2]}/settings`);
  assert.deepEqual(shot.size, { width: 1280, height: 800 });
  assert.deepEqual(shot.cookie, { name: "ticket_session", value: "session-1" }, "the browser carries the session the board gave");
  assert.equal(shot.ready, "main .shell-page h1");
});

test("the UI is on a port the capture chose, distinct from the instance's, and both children and the directory are gone at the end", async () => {
  const rig = harness();
  await captureRoute(rig.request, rig.deps);
  const uiPort = Number(rig.shots[0].origin.split(":", 3)[2]);
  const instancePort = Number(JSON.parse(rig.hosts[0]).tickets.providers.exposure.port);
  assert.notEqual(uiPort, instancePort, "the instance and the board never share a port");
  assert.equal(rig.children.every((running) => (running as Child).stopped), true, "both children are stopped");
  assert.equal(existsSync(rig.dir), false, "the throwaway directory is removed");
});

test("the throwaway directory and both children are removed when the browser fails", async () => {
  const rig = harness({ shoot: async () => { throw new Error("the browser could not start"); } });
  await assert.rejects(captureRoute(rig.request, rig.deps), /the browser could not start/);
  assert.equal(rig.children.every((running) => running.stopped), true);
  assert.equal(existsSync(rig.dir), false);
});

test("a server that stops before it answers is refused with what it printed, and the rest is removed", async () => {
  const rig = harness({ listening: async () => false }, () => childThat("ERROR: the state folder is locked", { exited: true }));
  await assert.rejects(captureRoute(rig.request, rig.deps), (error: Error) => error instanceof CaptureRefusal && /ticket:serve stopped before it answered .*the state folder is locked/.test(error.message));
  assert.equal(existsSync(rig.dir), false);
  assert.equal(rig.children.every((running) => running.stopped), true);
});

test("a server that never answers is refused once its start time has passed, and the rest is removed", async () => {
  let tick = 0;
  const rig = harness({ listening: async () => false, now: () => { tick += 20_000; return tick; } });
  await assert.rejects(captureRoute(rig.request, rig.deps), (error: Error) => error instanceof CaptureRefusal && /ticket:serve did not answer on 127\.0\.0\.1:\d+ within 30 seconds/.test(error.message));
  assert.equal(existsSync(rig.dir), false);
  assert.equal(rig.children.every((running) => running.stopped), true);
});

test("a --queue file is copied into the throwaway state folder, where the board reads it", async () => {
  const rig = harness();
  await captureRoute({ ...rig.request, queue: "/tmp/queue.json" }, rig.deps);
  assert.deepEqual(rig.copies, [["/tmp/queue.json", join(rig.dir, "state", "tickets", "queue.json")]]);
});

test("HEY-274: the copied queue is whole, whether the board keeps it in a database or in one file, and a file that is not there is refused", () => {
  const dir = tmpDir("capture-queue-");
  const [from, to] = [join(dir, "queue.json"), join(dir, "copy", "queue.json")];
  const queue = { ...emptyQueue(2), runLog: { "NBF-1": [{ at: 1, kind: "dismissed" as const }] } };
  openQueueFiles({ path: from, max: 2, log: assert.fail }).save(queue);
  copyQueue(from, to);
  assert.deepEqual(loadQueue(to, 9), queue);
  copyQueue(to, join(dir, "again.json"));
  assert.deepEqual(loadQueue(join(dir, "again.json"), 9), queue);
  assert.throws(() => copyQueue(join(dir, "none.json"), to), CaptureRefusal);
});

test("a capture writes to the file it is given, making the folders it needs", async () => {
  const rig = harness();
  const target = join(rig.outDir, "deep", "settings.png");
  const written = await captureRoute({ ...rig.request, out: target }, rig.deps);
  assert.equal(written, target);
  assert.equal(existsSync(target), true);
});

test("captureFile names a file inside a folder, and keeps a file's own name", () => {
  const isDirectory = (path: string) => path === "/shots";
  assert.equal(captureFile("/shots", "settings-1280x800.png", isDirectory), "/shots/settings-1280x800.png");
  assert.equal(captureFile("/new/", "settings-1280x800.png", () => false), "/new/settings-1280x800.png", "a trailing slash names a folder that is yet to be made");
  assert.equal(captureFile("/shots/a.png", "settings-1280x800.png", isDirectory), "/shots/a.png");
});

/** A folder, `root` or a new temporary one, laid out as a checkout: the capture command's source, and a `package.json` of `name`. */
function checkoutFolder(name = "atomaut", root = tmpDir("capture-checkout-")): string {
  mkdirSync(join(root, "src", "ticket-mode"), { recursive: true });
  writeFileSync(join(root, "src", "ticket-mode", "capture-command.ts"), "");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name }));
  return root;
}

test("HEY-349: a capture run in another checkout is refused before anything starts, and names both checkouts and the command to run", async () => {
  const [running, working] = [checkoutFolder(), checkoutFolder()];
  const rig = harness({ checkout: running, workingCheckout: () => working, chromium: () => assert.fail("the refusal comes before the Chromium check") });
  await assert.rejects(captureRoute(rig.request, rig.deps), (error: Error) => error instanceof CaptureRefusal
    && error.message.includes(`this would capture ${running}, not ${working}`) && error.message.includes(`From ${working}, run "pnpm ui:build && node src/bin.ts ticket:capture /settings"`));
  assert.equal(rig.spawned.length, 0, "no child starts");
  assert.equal(rig.shots.length, 0, "no PNG");
});

test("HEY-349: a capture run in its own checkout, through a symlink too, or outside any checkout, goes ahead and says which checkout it captured", async () => {
  const running = checkoutFolder();
  const link = join(tmpDir("capture-link-"), "current");
  symlinkSync(running, link);
  for (const working of [running, link, null]) await assertCaptures(running, working);
});

test("HEY-349: a capture that wrote nothing names no checkout", async () => {
  const rig = harness({ shoot: async () => { throw new Error("the browser could not start"); }, note: () => assert.fail("nothing was captured") });
  await assert.rejects(captureRoute(rig.request, rig.deps), /the browser could not start/);
});

test("HEY-349: the checkout around a folder is found from a nested one, past a package.json of another name, and is null outside one", () => {
  const root = checkoutFolder();
  const nested = join(root, "ui", "src");
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(root, "ui", "package.json"), JSON.stringify({ name: "atomaut-ui" }));
  assert.equal(checkoutAround(root), root);
  assert.equal(checkoutAround(nested), root);
  const other = checkoutFolder("something-else", join(root, "vendor", "other"));
  assert.equal(checkoutAround(other), root, "a folder with the source and another name is passed over");
  assert.equal(checkoutAround(tmpDir("capture-outside-")), null);
});

test("HEY-349: a checkout whose package.json cannot be parsed is an error, never passed over", () => {
  const root = checkoutFolder();
  writeFileSync(join(root, "package.json"), "<<<<<<< HEAD\n");
  assert.throws(() => checkoutAround(root), SyntaxError);
});

test("HEY-349: the real command, run from inside another checkout, exits 1 and names both checkouts", () => {
  const bin = fileURLToPath(new URL("../bin.ts", import.meta.url));
  const working = checkoutFolder();
  const said = spawnSync(process.execPath, [bin, "ticket:capture", "/settings"], { cwd: working, encoding: "utf8" });
  assert.equal(said.status, 1, said.stderr);
  assert.ok(said.stderr.includes(`this would capture ${fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "")}, not ${working}`), said.stderr);
  assert.equal(said.stdout, "");
});
