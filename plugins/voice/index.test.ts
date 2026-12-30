// @ts-check
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { runMessagingConformance } from "../../src/plugins/conformance/messaging.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { writeVoiceprint } from "./enrolment/voiceprint.ts";
import type { StartedChild } from "./fakes/fake-child.ts";
import { fakeClaude } from "./fakes/fake-claude.ts";
import { FakeProcesses } from "./fakes/fake-processes.ts";
import { fakeServers } from "./fakes/fake-servers.ts";
import { Front, PASS, SELF } from "./front.ts";
import { create, createVoiceProvider, frontOf, onboardSteps, pair, voiceMatchFor } from "./index.ts";
import type { Condition, ListeningOptions, MessageText, RefusalError } from "./index.types.ts";
import { readMicrophoneState, recordMicrophoneState } from "./microphone-state.ts";
import { realSleep } from "./seams.ts";
import { WAKE_PHRASES } from "./send.ts";
import { voiceSettings } from "./settings.ts";
import { LEAD_IN_MS } from "./speech/tts.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-plugin-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A player, `child`, takes 3 ms for each byte of speech after the lead-in's silence, so that the longest reply plays for longer than the contract's interrupt deadline. */
const playMs = (child: StartedChild) => (Buffer.concat(child.input).length - (24_000 * LEAD_IN_MS / 1000) * 2) * 3;

/** A state folder of its own under the scratch one, for each provider a test makes. */
const freshStateDirectory = (() => {
  let next = 0;
  return () => join(scratch, `state-${next++}`);
})();

function voice(settings: Record<string, unknown> = {}) {
  const processes = new FakeProcesses({ playMs });
  const provider = createVoiceProvider({
    settings: voiceSettings(settings), fetch: fakeServers().fetch, processes, findProgram: (name) => (name === "ffplay" ? name : null),
    stateDir: freshStateDirectory(), temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {}, program: { binary: "/opt/node", pid: process.pid },
  });
  return { provider, processes };
}

for (const duplex of ["half", "full"]) {
  test(`the provider passes the messaging contract's suite, ${duplex} duplex`, async () => {
    const { passed, skipped } = await runMessagingConformance(voice({ duplex }).provider);
    for (const check of ["spoken-form-is-enforced", "interrupt-stops-a-send", "duplex-declares-interrupt", "identity-shape"]) assert.ok(passed.includes(check), `${check} in ${passed}`);
    assert.deepEqual(skipped.map(({ check }) => check).filter((check) => /interrupt|spoken|duplex|identity/.test(check)), []);
  });
}

test("what it declares: spoken, 600 characters, one destination, no silence, buttons, replies or conversation, and the room's identity", () => {
  const { provider } = voice();
  assert.deepEqual(provider.capabilities, { silent: false, buttons: false, replies: false, conversation: false, maxText: 600, destinations: 1, spoken: true, duplex: "half", acknowledges: false, restartsWhenQuiet: true });
  assert.deepEqual([provider.id, provider.identity, typeof provider.listen, typeof provider.interrupt], ["voice", { from: "voice:room" }, "function", "function"]);
});

test("create touches nothing: no program runs and no file is written until it sends or listens", () => {
  const stateDirectory = join(scratch, "untouched");
  create({}, fakePluginDependencies({ stateDir: stateDirectory }));
  assert.equal(existsSync(stateDirectory), false);
  assert.throws(() => create({ duplex: "quarter" }, fakePluginDependencies({ stateDir: stateDirectory })), /voice: messaging\.duplex must be "half" or "full"/);
});

test("there is nothing to pair", async () => {
  const printed: string[] = [];
  assert.equal(await pair({ tokenFile: "", chairmanFile: "", print: (line) => { printed.push(line); } }, fakePluginDependencies()), 0);
  assert.deepEqual(printed, ["voice needs no pairing: run atomaut doctor for its self-test"]);
  assert.deepEqual(onboardSteps, []);
});

test("listen records, hears and forwards through the provider's own microphone and Whisper, and abort ends it", async () => {
  const processes = new FakeProcesses();
  const provider = createVoiceProvider({
    settings: voiceSettings({}), fetch: fakeServers({ transcript: () => "hey claude what is ready" }).fetch, processes, findProgram: () => null,
    stateDir: freshStateDirectory(), temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {}, program: { binary: "/opt/node", pid: process.pid },
  });
  const controller = new AbortController();
  const forwarded: unknown[] = [];
  const listening = provider.listen?.({
    inbound: { handle: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }), accept: (event) => ({ action: "forward", accepted: event as never }) },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: realSleep, signal: controller.signal,
    onForward: (accepted) => { forwarded.push((accepted as MessageText).text); controller.abort(); },
  });
  while (processes.started.length === 0) await realSleep(1);
  const tone = Buffer.alloc(32_000);
  for (let at = 0; at < 16_000; at += 1) tone.writeInt16LE(at % 2 === 0 ? 8000 : -8000, at * 2);
  const pastEndSilence = Buffer.alloc(64_000);
  processes.started[0].stdout.write(Buffer.concat([tone, pastEndSilence]));
  await listening;
  assert.deepEqual(forwarded, ["what is ready"]);
});

/** A listener over fake programs, with the `settings` of the project and `over` what a test replaces: what it needs to drive the microphone and see what the provider says about it. */
function listening({ settings = {}, over = {} }: ListeningOptions = {}) {
  const processes = new FakeProcesses();
  const stateDirectory = freshStateDirectory();
  const provider = createVoiceProvider({
    settings: voiceSettings(settings), fetch: over.fetch ?? fakeServers().fetch, processes, findProgram: over.findProgram ?? ((name) => (name === "afplay" ? "/usr/bin/afplay" : null)),
    stateDir: stateDirectory, temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: over.log ?? (() => {}), program: { binary: "/opt/homebrew/opt/node/bin/node", pid: process.pid },
  });
  const controller = new AbortController();
  const done = provider.listen?.({
    inbound: { handle: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }), accept: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }) },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: (ms) => realSleep(Math.min(ms, 5)), signal: controller.signal, onForward: () => {},
  });
  const earcons = () => processes.started.filter(({ program }) => program === "afplay").map(({ args }) => args.at(-1));
  const until = async (isMet: Condition) => {
    for (let tries = 0; !isMet(); tries += 1) {
      assert.ok(tries < 400, "the condition never held");
      await realSleep(5);
    }
  };
  const recorders = () => processes.started.filter(({ program }) => program === "ffmpeg");
  const microphone = async (count = 1) => {
    await until(() => recorders().length >= count);
    return recorders()[count - 1];
  };
  const stop = async () => { controller.abort(); await done; };
  return { processes, stateDir: stateDirectory, microphone, earcons, until, stop };
}

const SOUND = Buffer.alloc(960).fill(1);
const FRAMES_OF_SILENCE = 100;

test("HEY-71: the first time the listener hears the microphone it plays the sleep sound, Bottle, once", async () => {
  const world = listening();
  const ffmpeg = await world.microphone();
  ffmpeg.stdout.write(SOUND);
  await world.until(() => world.earcons().length > 0);
  ffmpeg.stdout.write(Buffer.concat([SOUND, Buffer.alloc(960 * FRAMES_OF_SILENCE)]));
  const state = () => readMicrophoneState(join(world.stateDir, "voice"), (path) => readFileSync(path, "utf8"))?.state;
  await world.until(() => state() === "silent");
  const second = await world.microphone(2);
  second.stdout.write(SOUND);
  await world.until(() => state() === "hearing");
  await realSleep(40);
  assert.deepEqual(world.earcons(), ["/System/Library/Sounds/Bottle.aiff"], "hearing again after a silence is not a first time");
  await world.stop();
});

test("HEY-71: with earcons off the listener hears the microphone and plays nothing", async () => {
  const world = listening({ settings: { earcons: false } });
  const ffmpeg = await world.microphone();
  ffmpeg.stdout.write(SOUND);
  await realSleep(40);
  assert.equal(readMicrophoneState(join(world.stateDir, "voice"), (path) => readFileSync(path, "utf8"))?.state, "hearing", "it did hear");
  assert.deepEqual(world.earcons(), []);
  await world.stop();
});

test("HEY-71: it writes what the microphone does to microphone.json, for doctor: silent with the program that lacks the grant, then hearing; no audio and readable by its owner only", async () => {
  const world = listening({ settings: { earcons: false } });
  const ffmpeg = await world.microphone();
  const read = () => readMicrophoneState(join(world.stateDir, "voice"), (path) => readFileSync(path, "utf8"));
  ffmpeg.stdout.write(Buffer.alloc(960 * FRAMES_OF_SILENCE));
  await world.until(() => read()?.state === "silent");
  assert.deepEqual([read()?.binary, read()?.pid], ["/opt/homebrew/opt/node/bin/node", process.pid]);
  assert.equal(statSync(join(world.stateDir, "voice", "microphone.json")).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(join(world.stateDir, "voice", "microphone.json"), "utf8"), /transcript|text|audio/i);
  await world.stop();
});

test("HEY-71: it opens no microphone until Whisper and Kokoro answer, and then it does", async () => {
  let isUp = false;
  const logged: string[] = [];
  const answering = (async (url: string) => {
    if (!isUp) throw new TypeError(`fetch failed: ${url}`);
    return new Response("{}");
  }) as typeof fetch;
  const world = listening({ over: { fetch: answering, log: (line) => { logged.push(line); } } });
  await realSleep(50);
  assert.deepEqual(world.processes.started, [], "no ffmpeg while the servers are down");
  await world.until(() => logged.length === 2);
  assert.deepEqual(logged.toSorted((first, second) => (first < second ? -1 : Number(first > second))), ["voice: waiting for Kokoro at http://127.0.0.1:8880/v1", "voice: waiting for Whisper at http://127.0.0.1:2022/v1"]);
  isUp = true;
  await world.microphone();
  await world.stop();
});

test("HEY-296: a listener still waiting for its servers ends when its release is replaced, with the microphone never opened", async () => {
  const processes = new FakeProcesses();
  const provider = createVoiceProvider({
    settings: voiceSettings({}), fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch, processes, findProgram: () => null,
    stateDir: freshStateDirectory(), temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {}, program: { binary: "/opt/node", pid: process.pid },
  });
  let isReplaced = false;
  const done = provider.listen?.({
    inbound: { handle: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }), accept: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }) },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: async () => { await realSleep(1); isReplaced = true; }, signal: new AbortController().signal,
    onForward: () => {}, endWhenQuiet: () => isReplaced,
  });
  await done;
  assert.deepEqual(processes.started, []);
});

test("HEY-296: a listener waiting for its servers drops what an earlier one recorded of the microphone, which doctor would read as its own", async () => {
  const stateDirectory = freshStateDirectory();
  recordMicrophoneState(join(stateDirectory, "voice"), { state: "hearing", binary: "/opt/node", pid: 1, at: new Date(0).toISOString() });
  const provider = createVoiceProvider({
    settings: voiceSettings({}), fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch, processes: new FakeProcesses(), findProgram: () => null,
    stateDir: stateDirectory, temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {}, program: { binary: "/opt/node", pid: process.pid },
  });
  const controller = new AbortController();
  const done = provider.listen?.({
    inbound: { handle: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }), accept: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }) },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: async () => { controller.abort(); }, signal: controller.signal, onForward: () => {},
  });
  await done;
  assert.equal(readMicrophoneState(join(stateDirectory, "voice"), (path) => readFileSync(path, "utf8")), null);
});

test("HEY-71: with speak off the listener does not wait for Kokoro, which it is never asked", async () => {
  const asked: string[] = [];
  const answering = (async (url: string) => {
    asked.push(url);
    if (url.includes(":8880")) throw new TypeError("Kokoro is down");
    return new Response("{}");
  }) as typeof fetch;
  const world = listening({ settings: { speak: false }, over: { fetch: answering } });
  await world.microphone();
  assert.deepEqual(asked.filter((url) => url.includes(":8880")), [], "Kokoro was not even asked");
  await world.stop();
});

test("voiceprint on with no voiceprint enrolled is refused by name, saying to run enrol.ts, before the microphone opens", () => {
  const stateDirectory = join(scratch, "no-print");
  assert.throws(() => create({ voiceprint: "on" }, fakePluginDependencies({ stateDir: stateDirectory })), (error: RefusalError) => error.refusal === true && /run plugins\/voice\/enrolment\/enrol\.ts/.test(error.message));
});

test("a voiceprint recorded through another capture than the listener's is set aside, said once in the log with how to enrol again, so it cannot drop the enrolled person", () => {
  const stateDirectory = join(scratch, "other-capture");
  writeVoiceprint(stateDirectory, [1, 0], "ffmpeg");
  const logged: string[] = [];
  const settings = { voiceprint: "on", voiceprintThreshold: 0.35, capture: "helper" } as const;
  assert.deepEqual(voiceMatchFor({ stateDir: stateDirectory, log: (line) => { logged.push(line); } }, settings), {});
  assert.deepEqual(logged, ["voice: the voiceprint was recorded through ffmpeg, and the listener hears through helper, so it is not used: enrol again with atomaut voice:enrol --helper"]);
  assert.deepEqual(voiceMatchFor({ stateDir: stateDirectory, log: (line) => { logged.push(line); } }, { ...settings, voiceprint: "off" }), {});
  assert.equal(logged.length, 1);
});

test("HEY-72: capture helper is refused by name where there is no Mac, as a refusal that no restart mends, and touches nothing", { skip: process.platform === "darwin" }, () => {
  const stateDirectory = join(scratch, "no-mac");
  assert.throws(() => create({ capture: "helper" }, fakePluginDependencies({ stateDir: stateDirectory })), (error: RefusalError) => error.refusal === true && new RegExp(String.raw`voice: messaging\.capture "helper" needs macOS, and this is ${process.platform}`).test(error.message));
  assert.equal(existsSync(stateDirectory), false);
});

test("HEY-72: capture ffmpeg, the default, is made as before on any machine", () => {
  assert.doesNotThrow(() => create({ capture: "ffmpeg" }, fakePluginDependencies({ stateDir: join(scratch, "as-before") })));
});

test("ack spoken: \"hey Claude\" on its own is answered with a short spoken phrase, and not the Pop", async () => {
  const servers = fakeServers({ transcript: () => "Hey Claude." });
  const world = listening({ settings: { ack: "spoken" }, over: { fetch: servers.fetch, findProgram: (name) => (name === "ffplay" ? "/usr/bin/ffplay" : null) } });
  const ffmpeg = await world.microphone();
  const tone = Buffer.alloc(32_000);
  for (let at = 0; at < 16_000; at += 1) tone.writeInt16LE(at % 2 === 0 ? 8000 : -8000, at * 2);
  ffmpeg.stdout.write(Buffer.concat([tone, Buffer.alloc(64_000)]));
  await world.until(() => servers.spoken().length > 0);
  await world.stop();
  assert.deepEqual(servers.spoken(), [WAKE_PHRASES[0]]);
  assert.deepEqual(world.processes.started.map(({ program }) => program), ["ffmpeg", "ffplay"], "spoken through ffplay, and no system sound");
});

test("ack front, through the provider: the front starts when listening starts, answers small talk aloud without the liaison, is told each reply, and ends when listening ends", async () => {
  const claude = fakeClaude([`${SELF} You're welcome.`, `${PASS} Let me check.`]);
  const front = new Front({ processes: claude.processes, claude: "/bin/claude", folder: join(scratch, "front-provider"), log: () => {}, wait: () => new Promise(() => {}) });
  const servers = fakeServers({ transcript: () => "hey claude thanks nice one" });
  const processes = new FakeProcesses();
  const provider = createVoiceProvider({
    settings: voiceSettings({ ack: "front" }), fetch: servers.fetch, processes, findProgram: (name) => (name === "ffplay" ? "/usr/bin/ffplay" : null), stateDir: freshStateDirectory(),
    temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {}, program: { binary: "/opt/node", pid: process.pid }, front,
  });
  const controller = new AbortController();
  const forwarded: unknown[] = [];
  const done = provider.listen?.({
    inbound: { handle: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }), accept: (event) => ({ action: "forward", accepted: event as never }) },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: realSleep, signal: controller.signal, onForward: (accepted) => { forwarded.push(accepted); },
  });
  while (processes.started.every(({ program }) => program !== "ffmpeg")) await realSleep(1);
  assert.equal(claude.started.length, 1, "started before anything was said");
  const tone = Buffer.alloc(32_000);
  for (let at = 0; at < 16_000; at += 1) tone.writeInt16LE(at % 2 === 0 ? 8000 : -8000, at * 2);
  processes.started.find(({ program }) => program === "ffmpeg")?.stdout.write(Buffer.concat([tone, Buffer.alloc(64_000)]));
  while (servers.spoken().length === 0) await realSleep(5);
  await provider.send({ text: "Nothing is running." });
  await front.answer("anything else?");
  controller.abort();
  await done;
  assert.deepEqual(servers.spoken(), ["You're welcome.", "Nothing is running."]);
  assert.deepEqual(forwarded, [], "small talk the front answered is not given to the liaison");
  assert.deepEqual(claude.written, ["They said: thanks nice one", "(After looking it up, you told them: Nothing is running.)\nThey said: anything else?"]);
  assert.equal(claude.killed(), 1, "ended with the listener");
});

test("ack front: the message the front passes on reaches the liaison as the very value the inbound minted, unchanged, so the board's chairman check takes it; and the provider declares that it acknowledges", async () => {
  const claude = fakeClaude([`${PASS} Let me check the board.`]);
  const front = new Front({ processes: claude.processes, claude: "/bin/claude", folder: join(scratch, "front-pass"), log: () => {}, wait: () => new Promise(() => {}) });
  const servers = fakeServers({ transcript: () => "hey claude what is ready" });
  const processes = new FakeProcesses();
  const provider = createVoiceProvider({
    settings: voiceSettings({ ack: "front" }), fetch: servers.fetch, processes, findProgram: (name) => (name === "ffplay" ? "/usr/bin/ffplay" : null), stateDir: freshStateDirectory(),
    temporaryDirectory: scratch, now: Date.now, sleep: realSleep, log: () => {}, program: { binary: "/opt/node", pid: process.pid }, front,
  });
  const controller = new AbortController();
  const forwarded: unknown[] = [];
  const minted: unknown[] = [];
  const done = provider.listen?.({
    inbound: { handle: () => ({ action: "ignore", reason: "", chatId: null, chatType: null }), accept: (event) => { const accepted = Object.freeze({ ...(event as object) }); minted.push(accepted); return { action: "forward", accepted: accepted as never }; } },
    offsets: { read: () => undefined, write: () => {} }, chairman: { userId: 1, chatId: 1 }, sleep: realSleep, signal: controller.signal, onForward: (accepted) => { forwarded.push(accepted); },
  });
  while (processes.started.every(({ program }) => program !== "ffmpeg")) await realSleep(1);
  const tone = Buffer.alloc(32_000);
  for (let at = 0; at < 16_000; at += 1) tone.writeInt16LE(at % 2 === 0 ? 8000 : -8000, at * 2);
  processes.started.find(({ program }) => program === "ffmpeg")?.stdout.write(Buffer.concat([tone, Buffer.alloc(64_000)]));
  while (forwarded.length === 0) await realSleep(5);
  controller.abort();
  await done;
  assert.deepEqual(servers.spoken(), ["Let me check the board."]);
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0], minted[0], "the very value the inbound minted, not a copy");
  assert.equal((forwarded[0] as MessageText).text, "what is ready");
  assert.equal(provider.capabilities.acknowledges, true);
});

test("ack front: the front is the claude on the PATH, run in a folder of its own under the state directory; with none on the PATH there is no front", async () => {
  const bin = join(scratch, "front-bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), `#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"PASS: Okay."}]}}' '{"type":"result"}'; done\n`);
  chmodSync(join(bin, "claude"), 0o755);
  const stateDirectory = freshStateDirectory();
  const mode = (path: string) => (existsSync(path) ? statSync(path).mode : null);
  assert.doesNotThrow(() => create({ ack: "front" }, fakePluginDependencies({ stateDir: stateDirectory, env: { PATH: bin }, mode })));
  assert.equal(existsSync(stateDirectory), false, "made, it touches nothing");
  const front = frontOf({ env: { PATH: bin }, mode, stateDir: stateDirectory, log: () => {} });
  assert.deepEqual(await front.answer("what is ready"), { say: "Okay.", pass: true });
  front.close();
  assert.ok(existsSync(join(stateDirectory, "voice", "front")));
  assert.deepEqual(await frontOf({ env: { PATH: join(scratch, "empty") }, mode, stateDir: stateDirectory, log: () => {} }).answer("hello"), { say: "", pass: true });
});
