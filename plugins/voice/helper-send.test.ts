// @ts-check
/**
 * The ticket's acceptance, on the plugin's side and with no microphone: with `capture: "helper"` every sound the plugin makes goes to the voice helper, nothing is played or recorded by ffplay, afplay or
 * ffmpeg, a reply is stopped by telling the helper, and a person who talks over it, or says a stop phrase, stops it. The helper is a fake over a real Unix socket (`fake-helper.ts`).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ACKNOWLEDGEMENT } from "../../src/messaging/converse.ts";
import { FAKE_APP, type FakeHelperOptions, helperWorld } from "./fake-helper.ts";
import { fakeServers } from "./fake-servers.ts";
import { HelperClient } from "./helper-client.ts";
import { createVoiceProvider } from "./index.ts";
import { FRAME_MS, VAD } from "./levels.ts";
import { BARGE_IN_MS } from "./listen.ts";
import { realSleep } from "./seams.ts";
import { LEAD_IN_MS } from "./tts.ts";
import { voiceSettings } from "./settings.ts";

const until = async (condition: () => boolean) => {
  for (let tries = 0; !condition(); tries += 1) {
    assert.ok(tries < 600, "the condition never held");
    await realSleep(5);
  }
};

type Heard = Readonly<{ intents: string[]; forwarded: string[] }>;

/** The `device` each capture request carried, when the listener of `settings` opened the helper's microphone. */
async function capturedDevices(settings: Record<string, unknown>): Promise<unknown[]> {
  const world = voice({ earcons: false, ...settings });
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  world.controller.abort();
  await done;
  return world.helper.of("capture").map((request) => request.device);
}

/** A voice provider over a fake helper, with `settings` of the project's `messaging`, and `options`: a Whisper that hears `transcript`, and the helper's own. Nothing but `open` can be started: any other program is a failure of the test. */
function voice(settings: Record<string, unknown> = {}, { transcript = "", ...options }: FakeHelperOptions & { transcript?: string } = {}) {
  const world = helperWorld(options);
  after(world.cleanup);
  const logged: string[] = [];
  const servers = fakeServers({ transcript: () => transcript });
  const provider = createVoiceProvider({
    settings: voiceSettings({ capture: "helper", ...settings }), fetch: servers.fetch, processes: world.processes, findProgram: () => null, stateDir: world.stateDir,
    temporaryDirectory: world.stateDir, now: Date.now, sleep: realSleep, log: (line) => logged.push(line), program: { binary: FAKE_APP, pid: process.pid }, helper: world.client,
  });
  const controller = new AbortController();
  const heard: Heard = { intents: [], forwarded: [] };
  const listening = () => provider.listen?.({
    inbound: { handle: () => ({ action: "drop", reason: "" }), accept: (event) => ({ action: "forward", accepted: event as never }) },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: (ms) => realSleep(Math.min(ms, 5)), signal: controller.signal,
    onForward: (accepted) => { heard.forwarded.push((accepted as { text?: string }).text ?? ""); },
    onIntent: ({ kind }) => { heard.intents.push(kind); },
  });
  const programs = () => world.processes.started.map(({ program }) => program);
  const isRecorded = () => existsSync(join(world.stateDir, "voice", "player.json"));
  return { ...world, provider, logged, servers, controller, heard, listening, programs, isRecorded };
}

/** `frames` frames of 30 ms that are loud enough to be speech over a playing reply (the VAD's raised threshold). */
const speech = (frames: number) => {
  const audio = Buffer.alloc(frames * 960);
  for (let at = 0; at < audio.length; at += 2) audio.writeInt16LE((at / 2) % 2 === 0 ? 8000 : -8000, at);
  return audio;
};
const silence = (frames: number) => Buffer.alloc(frames * 960);
/** Frames of silence that end an utterance at the default pause, with some to spare. */
const UTTERANCE_END = Math.ceil(VAD.endSilenceMs / FRAME_MS) + 10;

test("a reply is streamed to the helper as raw PCM at Kokoro's rate, and nothing but open is started: no ffplay, no afplay, no ffmpeg", async () => {
  const { provider, helper, programs, servers } = voice();
  const sent = await provider.send({ text: "Two changes are ready." });
  assert.deepEqual([sent.silent, sent.interrupted], [false, undefined]);
  assert.deepEqual(helper.of("play"), [{ op: "play", rate: 24_000 }]);
  assert.equal(helper.heard[0].length, (24_000 * LEAD_IN_MS / 1000) * 2 + "Two changes are ready.".length, "every byte of the reply reached the helper, after the lead-in");
  assert.ok(helper.heard[0].subarray(0, 12_000).every((byte) => byte === 0), "the helper is given 250 ms of silence before the speech, so its output's start loses no word");
  assert.equal(servers.requests[0].speech?.response_format, "pcm");
  assert.deepEqual(programs(), ["open"], "only LaunchServices' open, which starts the helper");
});

test("an earcon is a system sound the helper plays by path, so that its echo is removed too, and the fixed acknowledgement is one", async () => {
  const { provider, helper, programs } = voice();
  await provider.send({ text: ACKNOWLEDGEMENT });
  assert.deepEqual(helper.of("play-file"), [{ op: "play-file", path: "/System/Library/Sounds/Tink.aiff" }]);
  assert.deepEqual(programs(), ["open"]);
});

test("with earcons off, nothing is played for the acknowledgement; with speak off, the helper is not even started", async () => {
  const quiet = voice({ earcons: false });
  await quiet.provider.send({ text: ACKNOWLEDGEMENT });
  assert.deepEqual([quiet.helper.requests, quiet.programs()], [[], []]);
  const logged = voice({ speak: false });
  await logged.provider.send({ text: "Done." });
  assert.deepEqual([logged.helper.requests, logged.programs(), logged.logged], [[], [], ["voice: not spoken: Done."]]);
});

test("interrupt tells the helper to stop and ends the send as interrupted, and signals no pid: the one on record is the sender's own", async () => {
  const { provider, helper, processes, isRecorded } = voice({}, { playMs: Infinity });
  const sending = provider.send({ text: "A long reply that goes on." });
  await until(() => helper.plays === 1 && isRecorded());
  await provider.interrupt?.();
  const sent = await sending;
  assert.deepEqual([sent.interrupted, helper.of("stop").length >= 1, helper.plays], [true, true, 0]);
  assert.deepEqual(processes.signals, [], "no process was killed, the sender's included");
});

test("an interrupt from another process of the same user stops the reply this one is playing", async () => {
  const { provider, helper, stateDir, processes, servers } = voice({}, { playMs: Infinity });
  const other = createVoiceProvider({
    settings: voiceSettings({ capture: "helper" }), fetch: servers.fetch, processes, findProgram: () => null, stateDir, temporaryDirectory: stateDir, now: Date.now, sleep: realSleep,
    log: () => {}, program: { binary: FAKE_APP, pid: process.pid }, helper: new HelperClient({ app: FAKE_APP, socket: helper.socket, processes, sleep: () => realSleep(2), exists: () => true }),
  });
  const sending = provider.send({ text: "Still talking." });
  await until(() => helper.plays === 1);
  await until(() => existsSync(join(stateDir, "voice", "player.json")));
  await other.interrupt?.();
  assert.equal((await sending).interrupted, true);
  assert.equal(helper.plays, 0);
});

test("a reply that is cut once it plays ends at the helper too, with nothing left playing", async () => {
  const { provider, helper, isRecorded } = voice({}, { playMs: Infinity });
  const sending = provider.send({ text: "One." });
  await until(() => helper.plays === 1 && isRecorded());
  await provider.interrupt?.();
  const sent = await sending;
  await until(() => helper.plays === 0);
  assert.deepEqual([sent.interrupted, helper.of("stop").length >= 1], [true, true]);
});

test("with the helper an absent duplex is full, and the provider says so", () => {
  assert.equal(voice().provider.capabilities.duplex, "full");
  assert.equal(voice({ duplex: "half" }).provider.capabilities.duplex, "half");
});

test("a helper is given if and only if capture is helper", () => {
  const { client, processes, stateDir } = helperWorld();
  const options = { fetch: fakeServers().fetch, processes, findProgram: () => null, stateDir, temporaryDirectory: stateDir, now: Date.now, sleep: realSleep, log: () => {}, program: { binary: "/node", pid: 1 } };
  assert.throws(() => createVoiceProvider({ ...options, settings: voiceSettings({ capture: "helper" }) }), /a helper is given if and only if messaging\.capture is "helper"/);
  assert.throws(() => createVoiceProvider({ ...options, settings: voiceSettings({}), helper: client }), /a helper is given if and only if/);
});

test("the listener hears from the helper's capture stream, not from ffmpeg, and forwards what the person says awake", async () => {
  const world = voice({}, { transcript: "hey claude what is ready" });
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  world.helper.speak(Buffer.concat([speech(30), silence(UTTERANCE_END)]));
  await until(() => world.heard.intents.length === 1 && world.heard.forwarded.length === 1);
  world.controller.abort();
  await done;
  assert.deepEqual([world.heard.intents, world.heard.forwarded, world.programs()], [["wake"], ["what is ready"], ["open"]]);
  assert.deepEqual(world.helper.of("capture"), [{ op: "capture", device: "default" }]);
});

test("a person who talks over the reply stops it, without waiting for the utterance to end, and the liaison is not interrupted", async () => {
  const world = voice({}, { playMs: Infinity, transcript: "what about the other one" });
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  const sending = world.provider.send({ text: "A long reply that goes on and on." });
  await until(() => world.helper.plays === 1 && world.isRecorded());
  const talking = BARGE_IN_MS / 30 + 2;
  world.helper.speak(speech(talking));
  await until(() => world.helper.of("stop").length >= 1);
  assert.equal((await sending).interrupted, true, "the reply was cut while the person was still talking");
  assert.equal(world.helper.plays, 0);
  world.helper.speak(silence(UTTERANCE_END));
  await realSleep(60);
  world.controller.abort();
  await done;
  assert.deepEqual(world.heard.intents, [], "asleep, and no stop phrase: talking over a reply means let me speak, not abandon the work");
});

test("a stop phrase over the reply stops it and sends the stop intent", async () => {
  const world = voice({}, { playMs: Infinity, transcript: "stop" });
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  const sending = world.provider.send({ text: "A long reply that goes on and on." });
  await until(() => world.helper.plays === 1 && world.isRecorded());
  world.helper.speak(Buffer.concat([speech(BARGE_IN_MS / 30 + 6), silence(UTTERANCE_END)]));
  await until(() => world.heard.intents.length === 1);
  assert.deepEqual([(await sending).interrupted, world.heard.intents, world.helper.plays], [true, ["stop"], 0]);
  world.controller.abort();
  await done;
});

test("what the reply itself leaves in the microphone, under the raised threshold, is not taken as input", async () => {
  const world = voice({}, { playMs: Infinity, transcript: "hey claude do something" });
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  const sending = world.provider.send({ text: "A long reply that goes on and on." });
  await until(() => world.helper.plays === 1 && world.isRecorded());
  const residue = Buffer.alloc(40 * 960);
  for (let at = 0; at < residue.length; at += 2) residue.writeInt16LE((at / 2) % 2 === 0 ? 300 : -300, at);
  world.helper.speak(Buffer.concat([residue, silence(UTTERANCE_END)]));
  await realSleep(80);
  assert.deepEqual([world.helper.of("stop"), world.heard.intents, world.heard.forwarded, world.helper.plays], [[], [], [], 1], "an echo of -40 dBFS neither cuts the reply nor wakes anything");
  await world.provider.interrupt?.();
  await sending;
  world.controller.abort();
  await done;
});

test("the first time the helper's microphone is heard, the listening sound is played through the helper", async () => {
  const world = voice({}, {});
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  world.helper.speak(speech(1));
  await until(() => world.helper.of("play-file").length === 1);
  assert.deepEqual(world.helper.of("play-file"), [{ op: "play-file", path: "/System/Library/Sounds/Bottle.aiff" }]);
  world.controller.abort();
  await done;
});

test("a microphone macOS has not granted to the helper is zeros, said once with the app's path, and microphone.json names the app", async () => {
  const world = voice({ earcons: false }, { microphone: "denied" });
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  world.helper.speak(silence(100));
  await until(() => world.logged.length > 0);
  assert.deepEqual(world.logged, [`voice: the microphone gives digital silence: macOS has not granted the microphone to ${FAKE_APP}`]);
  world.controller.abort();
  await done;
});

test("the helper is asked to record the inputDevice setting, as ffmpeg would: default unless it is set", async () => {
  assert.deepEqual(await capturedDevices({}), ["default"]);
  assert.deepEqual(await capturedDevices({ inputDevice: "MacBook Pro Microphone" }), ["MacBook Pro Microphone"]);
  assert.deepEqual(await capturedDevices({ inputDevice: 1 }), ["1"]);
});

test("zeros from a helper macOS HAS granted are not blamed on the grant: the line names the input the helper records from, and how to pick another", async () => {
  const world = voice({ earcons: false }, { microphone: "granted", input: "Daniel's iPhone Microphone" });
  const done = world.listening();
  await until(() => world.helper.captures === 1);
  world.helper.speak(silence(100));
  await until(() => world.logged.length > 0);
  assert.equal(world.logged.length, 1);
  assert.match(world.logged[0], /^voice: the voice helper's input Daniel's iPhone Microphone gives digital silence, though macOS has granted it the microphone: that input sends no sound/);
  assert.doesNotMatch(world.logged[0], /has not granted/);
  assert.match(world.logged[0], /inputDevice=default/);
  world.controller.abort();
  await done;
});
