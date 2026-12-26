// @ts-check
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACKNOWLEDGEMENT } from "../../src/messaging/converse.ts";
import { AUDIENCES } from "../../src/messaging/providers/provider-contract.ts";
import { speaking, writtenFormProblems } from "../../src/messaging/answers/spoken.ts";
import * as copies from "./contract-constants.ts";
import { FakeProcesses } from "./fakes/fake-processes.ts";
import { fakeServers } from "./fakes/fake-servers.ts";
import { createVoiceProvider } from "./index.ts";
import type { Condition } from "./index.types.ts";
import { realProcesses, realSleep } from "./seams.ts";
import type { Processes } from "./seams.types.ts";
import { firstSentenceOf, LEAD_IN_MS } from "./speech/tts.ts";
import { ACK_PHRASES, SLEEP_WORDS, Speaker, spokenWords, WAKE_PHRASES } from "./send.ts";
import type { FrontSpeakerOptions, SignalInit, SpokenMessage, VoiceSetup } from "./send.types.ts";
import { SpeechQueue } from "./queue/queue.ts";
import { voiceSettings } from "./settings.ts";
import { TURN_TIMEOUT_MS } from "./listening/turn.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-send-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const counter = { next: 0 };

/**
 * A speaker with `ack` ("front" unless given) over the fakes of `setup`, telling `told` each reply it says, and hearing the person while `isHearing` says so.
 * @param setup the fakes it speaks through
 * @param told the replies it said, in order
 * @param options what it is set up with
 * @param options.ack its `ack` setting
 * @param options.isHearing whether the person is talking
 */
function frontSpeaker(setup: ReturnType<typeof voice>, told: string[], { ack = "front", isHearing = () => false }: FrontSpeakerOptions = {}): Speaker {
  const settings = voiceSettings({ ack });
  const synthesis = { url: settings.ttsUrl, voice: settings.voice, fetch: setup.servers.fetch, processes: setup.processes, findProgram: (name: string) => `/bin/${name}`, temporaryDirectory: setup.temporaryDirectory };
  const queue = new SpeechQueue({ directory: join(setup.stateDir, "voice"), now: Date.now, isAlive: setup.processes.isAlive });
  return new Speaker({ queue, synthesis, sleep: realSleep, now: Date.now, log: () => {}, settings, isHearing, told: (reply) => { told.push(reply); } });
}

/**
 * A voice over fake programs and servers, with a state and a temporary directory of its own, of the plugin's `settings`, the `players` on PATH and what a test puts
 * `over` the rest; `options` are the fake programs'. `another` is a second process of the same user.
 */
function voice({ settings = {}, players = ["ffplay", "afplay"], over = {}, ...options }: VoiceSetup = {}) {
  const stateDirectory = join(scratch, `state-${counter.next}`);
  const temporaryDirectory = mkdtempSync(join(scratch, `tmp-${counter.next++}-`));
  const processes = new FakeProcesses(options);
  const servers = fakeServers();
  const logged: string[] = [];
  const another = () => createVoiceProvider({
    settings: voiceSettings(settings), fetch: servers.fetch, processes, findProgram: (name) => (players.includes(name) ? `/bin/${name}` : null), stateDir: stateDirectory,
    temporaryDirectory, now: Date.now, sleep: realSleep, log: (line) => { logged.push(line); }, program: { binary: "/opt/node", pid: process.pid }, ...over,
  });
  return { provider: another(), another, processes, servers, logged, stateDir: stateDirectory, temporaryDirectory };
}

/** The bytes of `LEAD_IN_MS` of Kokoro's 24 kHz 16-bit mono PCM. */
const LEAD_IN_BYTES = (24_000 * LEAD_IN_MS / 1000) * 2;

const until = async (isMet: Condition) => {
  for (let tries = 0; !isMet(); tries += 1) {
    assert.ok(tries < 400, "the condition never held");
    await realSleep(5);
  }
};

test("the copies of core's values are core's values", () => {
  assert.equal(copies.ACKNOWLEDGEMENT, ACKNOWLEDGEMENT);
  assert.deepEqual(copies.AUDIENCES, AUDIENCES);
});

test("the copies of core's two patterns refuse exactly what core calls written form", async () => {
  const { provider } = voice({ settings: { speak: false } });
  const samples = [
    "see https://example.com/x", "HTTP://EXAMPLE.COM.",
    // eslint-disable-next-line unicorn/prefer-https -- the copies of core's patterns are checked on plain http text too, which core refuses the same way
    "(http://a.b)", "https:// alone", "www.example.com", "done\nas of 10:00Z", "as of 10:00Z ", "done as of 10:00Z",
    "as of 10:00Z and more", "done\nas of 10:00", "plain words",
  ];
  for (const text of samples) {
    const isRefused = await isRejected(provider.send({ text }));
    assert.equal(isRefused, writtenFormProblems(text).length > 0, JSON.stringify(text));
  }
});

test("a reply is synthesised by Kokoro and streamed into ffplay, writing no file", async () => {
  const { provider, processes, servers, temporaryDirectory } = voice();
  const sent = await provider.send({ text: "Two changes are ready." });
  assert.deepEqual([sent.silent, sent.audience, sent.interrupted], [false, "ask", undefined]);
  const [player] = processes.started;
  assert.deepEqual([player.program, player.args.includes("-nodisp"), player.args.at(-1)], ["ffplay", true, "-"]);
  const fed = Buffer.concat(player.input);
  assert.equal(fed.length, LEAD_IN_BYTES + "Two changes are ready.".length);
  assert.ok(fed.subarray(0, LEAD_IN_BYTES).every((byte) => byte === 0), "it begins with 250 ms of silence, so the output's waking loses no word");
  assert.equal(fed.subarray(LEAD_IN_BYTES).toString(), "A".repeat("Two changes are ready.".length), "then every byte of the speech, in order");
  const [request] = servers.requests;
  assert.deepEqual([request.url, request.redirect, request.speech?.voice, request.speech?.response_format], ["http://127.0.0.1:8880/v1/audio/speech", "error", "af_heart", "pcm"]);
  assert.deepEqual(readdirSync(temporaryDirectory), []);
});

test("without ffplay a reply is one private file that afplay plays and that is removed", async () => {
  const { provider, processes, temporaryDirectory } = voice({ players: ["afplay"] });
  await provider.send({ text: "Done." });
  const [player] = processes.started;
  assert.deepEqual([player.program, player.played?.mode, player.played?.bytes], ["afplay", 0o600, "AAAAA"]);
  assert.equal(existsSync(player.played?.path ?? ""), false);
  assert.deepEqual(readdirSync(temporaryDirectory), []);
});

test("a reply that cannot be spoken rejects, so that it is not recorded as delivered", async () => {
  await assert.rejects(voice({ players: [] }).provider.send({ text: "Done." }), /neither ffplay nor afplay/);
  const down = voice({ over: { fetch: (async () => new Response("", { status: 503 })) as typeof fetch } });
  await assert.rejects(down.provider.send({ text: "Done." }), /the speech server answered 503/);
  const broken = voice({ playMs: () => Infinity });
  const sending = broken.provider.send({ text: "Done." });
  await until(() => broken.processes.started.length === 1);
  broken.processes.started[0].end(1);
  await assert.rejects(sending, /ffplay exited with 1/);
  const emptyMessage = await messageOfRejection(broken.another().send({ text: "" }));
  assert.equal(emptyMessage, "voice: there is no text to say");
});

/** Whether `promise` rejects. */
async function isRejected(promise: Promise<unknown>): Promise<boolean> {
  try {
    await promise;
    return false;
  } catch {
    return true;
  }
}

/** The message of the error that `promise` rejects with: the empty string when it resolves. */
async function messageOfRejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

test("a reply with time stamps and links is spoken with neither read aloud", async () => {
  const { provider, servers } = voice();
  const written = "**HEY-70** is [ready](https://github.com/x/y/pull/1) since 14:05Z (https://linear.app/a/HEY-70).\nSee www.example.com and `snake_case` at 2026-12-14T09:00:00Z.\nas of 14:06Z";
  await speaking(provider.capabilities, (message: SpokenMessage) => provider.send(message))({ text: written });
  const said = servers.spoken().join(" ");
  assert.doesNotMatch(said, /http|www|\/\/|\d{1,2}:\d{2}|as of|[*`\[\]]/);
  assert.match(said, /HEY-70 is ready since/);
  assert.match(said, /snake_case/);
});

test("spokenWords takes out what only reads well on a screen", () => {
  assert.equal(spokenWords("## Status\n- first\n1. second\n_quiet_ and [docs]"), "Status\nfirst\n1. second\nquiet and docs");
  assert.equal(spokenWords("Done as of 14:05Z, ratio 3:1."), "Done, ratio 3:1.");
  assert.equal(spokenWords("14:05Z"), "");
});

test("a send refuses what it cannot say: a link, a trailing stamp, too long a text and an unknown audience", async () => {
  const { provider, processes } = voice();
  await assert.rejects(provider.send({ text: "see https://example.com/x" }), /holds a URL or a time stamp/);
  await assert.rejects(provider.send({ text: "done\nas of 10:00Z" }), /holds a URL or a time stamp/);
  await assert.rejects(provider.send({ text: "a".repeat(601) }), /601 characters/);
  await assert.rejects(provider.send({ text: "hello", audience: "everybody" }), /"everybody" is not an audience/);
  const announced = await provider.send({ text: "hello", audience: "announcement" });
  assert.equal(announced.audience, "announcement");
  assert.equal(processes.started.length, 1);
});

test("the listener's acknowledgement is a short sound and not a sentence, and nothing when earcons are off", async () => {
  const on = voice();
  await on.provider.send({ text: ACKNOWLEDGEMENT, replyTo: "event-1" });
  assert.deepEqual(on.processes.started.map(({ program, args }) => [program, args[0]]), [["afplay", "/System/Library/Sounds/Tink.aiff"]]);
  assert.deepEqual(on.servers.requests, []);
  const off = voice({ settings: { earcons: false } });
  const silentAck = await off.provider.send({ text: ACKNOWLEDGEMENT });
  assert.match(silentAck.messageRef, /^voice-\d+-1$/);
  assert.equal(off.processes.started.length, 0);
});

test("ack spoken: the acknowledgement is a short phrase spoken through Kokoro, a different one each time, and no Tink, whatever earcons says", async () => {
  const { provider, processes, servers } = voice({ settings: { ack: "spoken", earcons: false } });
  for (let sent = 0; sent < 4; sent += 1) await provider.send({ text: ACKNOWLEDGEMENT });
  assert.deepEqual(servers.spoken(), [...ACK_PHRASES, ACK_PHRASES[0]]);
  assert.ok(processes.started.every(({ program }) => program === "ffplay"), "spoken, not a system sound");
  assert.ok(servers.spoken().every((phrase, at, all) => at === 0 || phrase !== all[at - 1]), "never the same words twice in a row");
});

test("ack spoken: an interrupt cuts it as it cuts a reply", async () => {
  const { provider, processes } = voice({ settings: { ack: "spoken" }, playMs: () => Infinity });
  const acknowledged = provider.send({ text: ACKNOWLEDGEMENT });
  await until(() => processes.started.length === 1);
  await provider.interrupt?.();
  await acknowledged;
  assert.equal(processes.isAlive(processes.started[0].pid as number), false);
});

test("ack spoken is left out while something else plays, and ack off says and plays nothing", async () => {
  const busy = voice({ settings: { ack: "spoken" }, playMs: () => Infinity });
  const reply = busy.provider.send({ text: "a long reply" });
  await until(() => busy.processes.started.length === 1);
  await busy.provider.send({ text: ACKNOWLEDGEMENT });
  assert.deepEqual(busy.servers.spoken(), ["a long reply"]);
  busy.processes.started[0].end(0);
  await reply;
  const off = voice({ settings: { ack: "off" } });
  await off.provider.send({ text: ACKNOWLEDGEMENT });
  assert.deepEqual([off.processes.started.length, off.servers.requests.length], [0, 0]);
});

test("a sound never waits its turn: while something plays it is left out, so a message is not held back and no sound comes late", async () => {
  const { provider, processes } = voice({ playMs: () => Infinity });
  const reply = provider.send({ text: "a long reply" });
  await until(() => processes.started.length === 1);
  const acknowledged = (async () => {
    await provider.send({ text: ACKNOWLEDGEMENT });
    return "sent";
  })();
  const waited = (async () => {
    await realSleep(500);
    return "waiting";
  })();
  assert.equal(await Promise.race([acknowledged, waited]), "sent");
  processes.started[0].end(0);
  await reply;
  await realSleep(150);
  assert.equal(processes.started.length, 1);
});

test("speak false logs the reply and synthesises nothing", async () => {
  const { provider, processes, servers, logged } = voice({ settings: { speak: false } });
  await provider.send({ text: "Two changes are ready." });
  assert.deepEqual([logged, processes.started.length, servers.requests.length], [["voice: not spoken: Two changes are ready."], 0, 0]);
});

test("two processes never speak over each other: the second waits for the first", async () => {
  const { provider, another, processes, servers } = voice({ playMs: () => Infinity });
  const first = provider.send({ text: "first" });
  await until(() => processes.started.length === 1);
  const second = another().send({ text: "second" });
  await realSleep(150);
  assert.deepEqual(servers.spoken(), ["first"]);
  processes.started[0].end(0);
  await first;
  await until(() => processes.started.length === 2);
  processes.started[1].end(0);
  await second;
  assert.deepEqual(servers.spoken(), ["first", "second"]);
});

test("an interrupt from another process kills the player and drops what was queued, within the contract's deadline", async () => {
  const { provider, another, processes, servers, stateDir: stateDirectory } = voice({ playMs: () => Infinity });
  const playing = provider.send({ text: "first" });
  await until(() => processes.started.length === 1 && existsSync(join(stateDirectory, "voice", "player.json")));
  const queued = provider.send({ text: "second" });
  const from = Date.now();
  await another().interrupt?.();
  const playedOut = await playing;
  const queuedOut = await queued;
  assert.deepEqual([playedOut.interrupted, queuedOut.interrupted], [true, true]);
  assert.ok(Date.now() - from < 1000);
  assert.deepEqual(processes.signals, [[processes.started[0].pid, "SIGTERM"]]);
  assert.deepEqual([servers.spoken(), processes.started.length], [["first"], 1]);
});

test("the reply file of a player that another process stopped is removed by the one that stopped it", async () => {
  const { provider, processes, temporaryDirectory } = voice({ players: ["afplay"], playMs: () => Infinity });
  const playing = provider.send({ text: "secret reply" });
  await until(() => processes.started.length === 1);
  const file = processes.started[0].played?.path ?? "";
  assert.equal(existsSync(file), true);
  const stopping = provider.interrupt?.();
  await stopping;
  assert.equal(existsSync(file), false);
  await playing;
  assert.deepEqual(readdirSync(temporaryDirectory), []);
});

test("an interrupt never removes a file this plugin did not make", async () => {
  const { provider, stateDir: stateDirectory } = voice();
  const bystander = join(scratch, "reply.wav");
  writeFileSync(bystander, "not ours");
  const sending = provider.send({ text: "hello" });
  const queue = join(stateDirectory, "voice");
  const firstName = readdirSync(queue)[0];
  const { id } = JSON.parse(readFileSync(join(queue, firstName), "utf8"));
  writeFileSync(join(queue, "player.json"), JSON.stringify({ ticket: id, pid: 1, file: bystander }));
  await provider.interrupt?.();
  await sending;
  assert.equal(existsSync(bystander), true);
});

test("an interrupt while Kokoro is still answering cancels the reply", async () => {
  let isRequested = false;
  const slow = (async (_url: string, init: SignalInit) => {
    isRequested = true;
    return new Promise<Response>((_resolve, reject) => { init.signal.addEventListener("abort", () => reject(init.signal.reason)); });
  }) as unknown as typeof fetch;
  const { provider, processes } = voice({ over: { fetch: slow } });
  const sending = provider.send({ text: "slow" });
  await until(() => isRequested);
  await provider.interrupt?.();
  const cutOut = await sending;
  assert.equal(cutOut.interrupted, true);
  assert.equal(processes.started.length, 0);
});

test("a queue that does not free is a failed send after 5 minutes, not a wait for ever", async () => {
  const clock = { now: 1_000 };
  const { provider, another, processes } = voice({ playMs: () => Infinity, over: { now: () => clock.now, sleep: async (ms) => { clock.now += ms * 100; await realSleep(1); } } });
  const first = provider.send({ text: "first" });
  await until(() => processes.started.length === 1);
  const from = clock.now;
  await assert.rejects(another().send({ text: "second" }), /did not free within 5 minutes/);
  assert.ok(clock.now - from >= TURN_TIMEOUT_MS);
  processes.started[0].end(0);
  await first;
});

test("with the real programs: ffplay is fed the audio on its input, and an interrupt kills it", async () => {
  const bin = mkdtempSync(join(scratch, "bin-"));
  const received = join(bin, "received");
  const player = join(bin, "ffplay");
  const script = (body: string) => {
    writeFileSync(player, `#!/bin/sh\n${body}\n`);
    chmodSync(player, 0o700);
  };
  const real: Processes = realProcesses;
  const { provider } = voice({ over: { processes: real, findProgram: (name) => (name === "ffplay" ? player : null) } });
  script(`cat > '${received}'`);
  await provider.send({ text: "heard" });
  assert.equal(readFileSync(received, "latin1"), `${"\0".repeat(LEAD_IN_BYTES)}AAAAA`, "the lead-in's silence, then the speech");
  script("exec sleep 30");
  const sending = provider.send({ text: "cut off" });
  const stateFile = join(scratch, `state-${counter.next - 1}`, "voice", "player.json");
  await until(() => existsSync(stateFile));
  const { pid } = JSON.parse(readFileSync(stateFile, "utf8"));
  assert.equal(realProcesses.isAlive(pid), true);
  await provider.interrupt?.();
  const finalOut = await sending;
  assert.equal(finalOut.interrupted, true);
  assert.equal(realProcesses.isAlive(pid), false);
});

test("a reply of several sentences is asked for as its first sentence and then the rest, and played as one stream in order", async () => {
  const { provider, processes, servers } = voice();
  const first = "Two changes are ready.";
  const rest = "The first one fixes the login page, and the second updates the docs.";
  await provider.send({ text: `${first} ${rest}` });
  assert.deepEqual(servers.spoken(), [first, rest]);
  const fed = Buffer.concat(processes.started[0].input);
  assert.equal(fed.length, LEAD_IN_BYTES + first.length + rest.length, "the lead-in once, then both parts' audio");
});

test("firstSentenceOf splits after the first sentence only when the rest is worth a request of its own", () => {
  assert.deepEqual(firstSentenceOf("Done. The pull request for the listener is ready to review."), ["Done.", "The pull request for the listener is ready to review."]);
  assert.deepEqual(firstSentenceOf("Is it ready? Yes."), ["Is it ready? Yes.", ""]);
  assert.deepEqual(firstSentenceOf("No full stop here"), ["No full stop here", ""]);
  assert.deepEqual(firstSentenceOf("Version 0.4.1 is out"), ["Version 0.4.1 is out", ""]);
});

for (const ack of ["front", "spoken"] as const) {
  test(`ack ${ack}: hey Claude on its own is answered aloud, and asking it to stop listening is answered aloud; the sleep sound at start and after quiet is never spoken`, async () => {
    const setup = voice();
    const speaker = frontSpeaker(setup, [], { ack });
    await speaker.earcon("sleep");
    await speaker.earcon("wake");
    await speaker.earcon("bye");
    assert.deepEqual(setup.servers.spoken(), [WAKE_PHRASES[0], SLEEP_WORDS]);
  });
}

test("ack front: the front's sentence is the acknowledgement, the plain phrase is said only when the front said nothing, and each reply is told to the front", async () => {
  const setup = voice();
  const told: string[] = [];
  const speaker = frontSpeaker(setup, told);
  await speaker.front({ say: "Let me check what's running.", pass: true });
  await speaker.send({ text: ACKNOWLEDGEMENT });
  await speaker.send({ text: ACKNOWLEDGEMENT });
  await speaker.send({ text: "Two runs are going." });
  await speaker.front({ say: "You're welcome.", pass: false });
  await speaker.send({ text: ACKNOWLEDGEMENT });
  assert.deepEqual(setup.servers.spoken(), ["Let me check what's running.", ACK_PHRASES[0], "Two runs are going.", "You're welcome.", ACK_PHRASES[1]],
    "after small talk the front answered alone, the next message the front gave nothing for is still acknowledged");
  assert.deepEqual(told, ["Two runs are going."]);
});

test("a reply waits while the person is still talking, and is said once they stop", async () => {
  const setup = voice();
  let isTalking = true;
  const speaker = frontSpeaker(setup, [], { isHearing: () => isTalking });
  const sent = speaker.send({ text: "The ticket is in the backlog." });
  await realSleep(300);
  assert.deepEqual(setup.servers.spoken(), [], "nothing is synthesised or played while they talk");
  isTalking = false;
  await sent;
  assert.deepEqual(setup.servers.spoken().join(" ").includes("backlog"), true);
});
