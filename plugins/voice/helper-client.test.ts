// @ts-check
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { FakeHelper, type FakeHelperOptions, shortDirectory } from "./fake-helper.ts";
import { FakeProcesses } from "./fake-processes.ts";
import { HELPER_PROTOCOL_VERSION, HelperClient, helperAppAt, helperSocketAt } from "./helper-client.ts";
import { realSleep } from "./seams.ts";

const scratch = shortDirectory("vhc-");
after(() => rmSync(scratch, { recursive: true, force: true }));
let next = 0;
/** The path of a socket no other test uses. */
const freshSocket = () => join(scratch, `${next++}.sock`);

const APP = "/Users/me/Library/Application Support/agent-org/VoiceHelper.app";

/** A client of a fake helper of `options` that is not running until `open` starts it, as it is for the real one. `running` starts it at once; `built` says whether the app is there. */
function world({ running = false, built = true, ...options }: FakeHelperOptions & { running?: boolean; built?: boolean } = {}) {
  const socket = freshSocket();
  const helper = new FakeHelper(socket, options);
  const processes = new FakeProcesses({ onStart: (child) => { if (child.program === "open") helper.start(); } });
  const client = new HelperClient({ app: APP, socket, processes, sleep: () => realSleep(2), exists: () => built });
  if (running) helper.start();
  after(() => helper.quit());
  return { helper, processes, client, socket };
}

const opens = (processes: FakeProcesses) => processes.started.filter(({ program }) => program === "open");
const until = async (condition: () => boolean) => {
  for (let tries = 0; !condition(); tries += 1) {
    assert.ok(tries < 400, "the condition never held");
    await realSleep(5);
  }
};
const PCM = Buffer.alloc(4800, 7);

test("where the app and its socket are: the app in a folder an agent-org update does not change, the socket in the state's voice folder", () => {
  assert.equal(helperAppAt("/Users/me"), APP);
  assert.equal(helperSocketAt("/state"), "/state/voice/helper.sock");
});

test("with no helper running it is started through LaunchServices, not spawned: open -g -j -a <app> --args --socket <path>, so the microphone is charged to the app and not to node", async () => {
  const { client, processes, helper, socket } = world();
  const status = await client.ready();
  assert.deepEqual(opens(processes).map(({ args }) => args), [["-g", "-j", "-a", APP, "--args", "--socket", socket]]);
  assert.deepEqual(processes.started.map(({ program }) => program), ["open"], "nothing else is started: not the helper itself, and no ffmpeg");
  assert.deepEqual([status, helper.of("status").length], [{ version: HELPER_PROTOCOL_VERSION, microphone: "granted", playing: false, input: null }, 1]);
});

test("a helper that already runs is not started again", async () => {
  const { client, processes } = world({ running: true });
  await client.ready();
  assert.deepEqual(processes.started, []);
});

test("an app that is not built is a refusal that says how to build it, and nothing is started", async () => {
  const { client, processes } = world({ built: false });
  await assert.rejects(client.ready(), (error: Error & { refusal?: boolean }) => error.refusal === true && /VoiceHelper\.app is not built: run plugins\/voice\/helper\/build\.sh/.test(error.message));
  assert.deepEqual(processes.started, []);
});

test("a helper of another protocol is a refusal that says to rebuild it, and it is not played to or recorded from", async () => {
  const { client, helper } = world({ running: true, version: HELPER_PROTOCOL_VERSION + 1 });
  const refused = (error: Error & { refusal?: boolean }) => error.refusal === true && /speaks protocol 3 and this plugin 2: rebuild it with plugins\/voice\/helper\/build\.sh/.test(error.message);
  await assert.rejects(client.ready(), refused);
  await assert.rejects(client.playFile("/System/Library/Sounds/Pop.aiff", { signal: new AbortController().signal }), refused);
  await assert.rejects(client.capture(new AbortController().signal).next(), refused);
  assert.deepEqual(helper.requests.map(({ op }) => op), ["status", "status", "status"]);
});

test("an open that fails is said, with its status", async () => {
  const socket = freshSocket();
  const processes = new FakeProcesses({ onStart: (child) => { if (child.program === "open") setTimeout(() => child.end(1), 1); } });
  const client = new HelperClient({ app: APP, socket, processes, sleep: () => realSleep(1), exists: () => true });
  await assert.rejects(client.ready(), /open could not start .*VoiceHelper\.app: it exited with 1/);
});

test("a helper that never answers is an error after ten seconds of polling, which a restart can mend", async () => {
  const socket = freshSocket();
  const slept: number[] = [];
  const client = new HelperClient({ app: APP, socket, processes: new FakeProcesses(), sleep: async (ms) => { slept.push(ms); }, exists: () => true });
  await assert.rejects(client.ready(), (error: Error & { refusal?: boolean }) => error.refusal === undefined && /did not answer at .* ten seconds after it was started/.test(error.message));
  assert.equal(slept.reduce((sum, ms) => sum + ms, 0), 10_000);
});

test("a socket path longer than macOS allows is refused by name, since it could never be bound", () => {
  const socket = `/${"a".repeat(104)}/helper.sock`;
  assert.throws(() => new HelperClient({ app: APP, socket, processes: new FakeProcesses(), sleep: realSleep, exists: () => true }), (error: Error & { refusal?: boolean }) => error.refusal === true && /over the 103 macOS allows/.test(error.message));
});

test("stop cuts what plays and answers once it has; with no helper running it starts nothing", async () => {
  const quiet = world();
  await quiet.client.stop();
  assert.deepEqual([quiet.processes.started, quiet.helper.isRunning], [[], false]);
  const { client, helper } = world({ running: true, playMs: Infinity });
  const playing = client.playFile("/System/Library/Sounds/Pop.aiff", { signal: new AbortController().signal });
  await until(() => helper.plays === 1);
  await client.stop();
  assert.deepEqual([await playing, helper.plays], ["stopped", 0]);
});

test("running answers null for a helper that is not there, and starts nothing", async () => {
  const { client, processes } = world();
  assert.equal(await client.running(), null);
  assert.deepEqual(processes.started, []);
  const there = world({ running: true });
  assert.deepEqual(await there.client.running(), { version: 2, microphone: "granted", playing: false, input: null });
});

test("a sound file is played by path, and the play ends when the helper says it is done", async () => {
  const { client, helper } = world();
  const told: string[] = [];
  const end = await client.playFile("/System/Library/Sounds/Bottle.aiff", { signal: new AbortController().signal, onPlaying: () => told.push("playing") });
  assert.deepEqual([end, told, helper.of("play-file")], ["done", ["playing"], [{ op: "play-file", path: "/System/Library/Sounds/Bottle.aiff" }]]);
});

test("a reply is streamed as it arrives, as raw PCM at its rate, and the play ends when the stream does", async () => {
  const { client, helper } = world();
  async function* reply() {
    yield PCM.subarray(0, 1000);
    await realSleep(10);
    yield PCM.subarray(1000);
  }
  const end = await client.playStream(reply(), 24_000, { signal: new AbortController().signal });
  assert.deepEqual([end, helper.of("play")], ["done", [{ op: "play", rate: 24_000 }]]);
  assert.deepEqual(helper.heard.map((heard) => heard.length), [PCM.length], "all of it, with nothing lost to the request line");
});

test("a play cut by its signal ends as stopped, and tells the helper to stop: a closed connection alone would let it play out what it has", async () => {
  const { client, helper } = world({ running: true, playMs: Infinity });
  const controller = new AbortController();
  let release = () => {};
  async function* endless() {
    yield PCM;
    await new Promise<void>((resolve) => { release = resolve; });
  }
  const playing = client.playStream(endless(), 24_000, { signal: controller.signal, onPlaying: () => undefined });
  await until(() => helper.plays === 1);
  controller.abort();
  assert.equal(await playing, "stopped");
  await until(() => helper.of("stop").length === 1);
  assert.equal(helper.plays, 0);
  release();
});

test("a signal that is already aborted plays nothing and still ends as stopped", async () => {
  const { client } = world({ running: true });
  const end = await client.playFile("/System/Library/Sounds/Pop.aiff", { signal: AbortSignal.abort() });
  assert.equal(end, "stopped");
});

test("capture is the helper's stream, chunk by chunk, until the signal aborts, which closes the connection", async () => {
  const { client, helper } = world();
  const controller = new AbortController();
  const heard: Buffer[] = [];
  const done = (async () => { for await (const chunk of client.capture(controller.signal)) heard.push(chunk); })();
  await until(() => helper.captures === 1);
  helper.speak(Buffer.alloc(960, 3));
  await until(() => heard.length > 0);
  assert.equal(Buffer.concat(heard).length, 960);
  controller.abort();
  await done;
  await until(() => helper.captures === 0);
  assert.deepEqual(helper.requests.map(({ op }) => op), ["status", "capture"]);
});

test("a helper that quits ends the capture stream, and does not hang it", async () => {
  const { client, helper } = world({ running: true });
  const done = (async () => { for await (const chunk of client.capture(new AbortController().signal)) void chunk; })();
  await until(() => helper.captures === 1);
  helper.quit();
  await done;
  assert.equal(helper.captures, 0);
});

test("HEY-72: a play cut while the helper is not reading lets go of its audio, and does not wait for a drain that never comes", async () => {
  const socket = freshSocket();
  const status = `${JSON.stringify({ version: HELPER_PROTOCOL_VERSION, microphone: "granted", playing: false })}\n`;
  const server = createServer({ allowHalfOpen: true }, (connection) => {
    connection.on("error", () => undefined);
    connection.once("data", (first: Buffer) => { if (first.toString().includes('"play"')) connection.pause(); else connection.end(status); });
  });
  await new Promise<void>((resolve) => { server.listen(socket, resolve); });
  after(() => { server.close(); });
  const released = { done: false };
  async function* endless() {
    try { for (;;) yield Buffer.alloc(1 << 20); } finally { released.done = true; }
  }
  const client = new HelperClient({ app: APP, socket, processes: new FakeProcesses(), sleep: () => realSleep(2), exists: () => true });
  const cut = new AbortController();
  const playing = client.playStream(endless(), 24_000, { signal: cut.signal });
  await realSleep(100);
  cut.abort();
  assert.equal(await playing, "stopped");
  await until(() => released.done);
  assert.equal(released.done, true);
});
