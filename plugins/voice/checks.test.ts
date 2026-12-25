// @ts-check
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDeps as fakePluginDependencies } from "../../src/plugins/fakes/deps.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NO_SOUND_DEVICE } from "./capture.ts";
import { FakeHelper, shortDirectory } from "./fake-helper.ts";
import { helperAppAt } from "./helper-client.ts";
import { doctorChecks } from "./index.ts";
import type { MicrophoneState } from "./microphone-state.types.ts";
import type { DoctorWorld, WithHelperOptions } from "./checks.types.ts";
import type { FakeHelperOptions } from "./fake-helper.types.ts";

/** A recorded byte with sound in it, where a silent recording has only zeros. */
const SOUND_BYTE = "\u{1}";

const LISTENER = "/opt/homebrew/opt/node/bin/node";
const stateFile = (state: MicrophoneState["state"], pid: number): MicrophoneState => ({ state, binary: LISTENER, pid, at: "2026-12-15T07:00:00.000Z" });

const rows = async (world: DoctorWorld, settings = {}) => {
  const checks = await doctorChecks(settings, dependencies(world).deps);
  return checks.map(({ name, ok, detail }) => ({ name, ok, detail }));
};
const failing = async (world: DoctorWorld, settings = {}) => {
  const shown = await rows(world, settings);
  return shown.filter(({ ok }) => !ok).map(({ detail }) => detail);
};

function dependencies({ down = [], ffmpeg = true, microphone = true, silent = false, players = ["ffplay"], listener }: DoctorWorld = {}) {
  const ran: (readonly string[])[] = [];
  const asked: string[] = [];
  return {
    ran, asked,
    deps: fakePluginDependencies({
      env: { PATH: "/usr/bin:/opt/bin" },
      readFile: (path) => {
        if (listener !== undefined && path === "/state/voice/microphone.json") return JSON.stringify(listener);
        throw new Error(`ENOENT: ${path}`);
      },
      mode: (path) => (players.some((name) => path === `/opt/bin/${name}`) ? 0o755 : null),
      fetch: (async (url: string) => {
        asked.push(url);
        if (down.some((part) => url.includes(part))) throw new TypeError("fetch failed");
        return new Response("not found", { status: 404 });
      }) as typeof fetch,
      execAsync: async (_file, commandArguments) => {
        ran.push(commandArguments);
        const isVersion = commandArguments[0] === "-version";
        const status = ffmpeg ? (isVersion || microphone ? 0 : 1) : 127;
        const heard = silent && !isVersion ? "\0".repeat(96_000) : "bytes";
        return { status, stdout: status === 0 ? heard : "", stderr: "", spawnError: ffmpeg ? undefined : "ENOENT" };
      },
    }),
  };
}

test("all is well: each server answers, ffmpeg runs, the microphone records, the listener has not opened it yet and there is a player", async () => {
  const world = dependencies();
  const checks = await doctorChecks({}, world.deps);
  assert.deepEqual(checks.map(({ name, ok, fix }) => [name, ok, fix]), [
    ["voice Whisper", true, null], ["voice Kokoro", true, null], ["voice ffmpeg", true, null], ["voice microphone", true, null], ["voice listener microphone", true, null], ["voice player", true, null],
  ]);
  assert.deepEqual(world.asked.toSorted((first, second) => (first < second ? -1 : Number(first > second))), ["http://127.0.0.1:2022/v1/models", "http://127.0.0.1:8880/v1/audio/voices"]);
  assert.deepEqual(world.ran[1].slice(world.ran[1].indexOf("-i"), world.ran[1].indexOf("-ar")), ["-i", ":default", "-t", "3"], "three seconds of the input System Settings picks, not avfoundation's device 0");
});

test("Whisper down is named, and Kokoro down is named, each alone", async () => {
  assert.deepEqual(await failing({ down: [":2022"] }), ["Whisper is not answering at http://127.0.0.1:2022/v1"]);
  assert.deepEqual(await failing({ down: [":8880"] }), ["Kokoro is not answering at http://127.0.0.1:8880/v1"]);
});

test("HEY-296: the fix for a server that is down says to restart the listener, which read its address when it started", async () => {
  const checks = await doctorChecks({}, dependencies({ down: [":2022"] }).deps);
  assert.match(checks[0].fix ?? "", /voice sttUrl=<url>`, then restart the listener/);
});

test("a missing ffmpeg, a microphone that cannot be opened and a missing player are each named", async () => {
  assert.deepEqual(await failing({ ffmpeg: false }), ["ffmpeg not found on PATH"]);
  assert.deepEqual(await failing({ microphone: false }, { inputDevice: 3 }), ["the microphone input :3 could not be opened"]);
  assert.deepEqual(await failing({ players: [] }), ["neither ffplay nor afplay is on PATH"]);
  assert.deepEqual(await failing({ players: ["afplay"] }), []);
});

test("a setting that would be refused is one failed row saying why, and nothing is probed", async () => {
  const world = dependencies();
  // eslint-disable-next-line unicorn/prefer-https -- the test needs a plain http URL, to see that a host which is not this machine is refused by name
  const checks = await doctorChecks({ sttUrl: "http://example.com/v1" }, world.deps);
  assert.deepEqual(checks.map(({ name, ok }) => [name, ok]), [["voice settings", false]]);
  assert.match(checks[0].detail, /voice: messaging\.sttUrl must be/);
  assert.deepEqual([world.asked, world.ran], [[], []]);
});

test("a microphone that gives only digital silence fails, naming the device, the grant of the program that runs doctor, and a device that sends no sound", async () => {
  const checks = await doctorChecks({}, dependencies({ silent: true }).deps);
  const row = checks.find(({ name }) => name === "voice microphone");
  assert.equal(row?.ok, false);
  assert.equal(row?.detail, `the microphone input :default gives only digital silence: macOS has not granted the microphone to the program that runs doctor (your terminal app), or ${NO_SOUND_DEVICE}`);
  assert.equal(row?.fix, "System Settings › Privacy & Security › Microphone: turn on your terminal app; if it is on, set inputDevice to a device that sends sound");
  assert.deepEqual(checks.filter(({ ok }) => !ok).map(({ name }) => name), ["voice microphone"], "nothing else is blamed");
});

test("a recording with one sample of sound is a microphone that hears, and an empty one is not opened", async () => {
  const world = dependencies();
  const noisy = fakePluginDependencies({ ...world.deps, execAsync: async (_file, commandArguments) => ({ status: 0, stdout: commandArguments[0] === "-version" ? "ffmpeg" : `${"\0".repeat(95_999)}${SOUND_BYTE}`, stderr: "" }) });
  const noisyChecks = await doctorChecks({}, noisy);
  assert.deepEqual(noisyChecks.filter(({ ok }) => !ok), []);
  assert.deepEqual(await failing({ microphone: false }), ["the microphone input :default could not be opened"], "no output is not silence: it is a microphone that did not open");
});

/** The pid of a process that has ended: no pid a test makes up is certain to be free. */
function endedPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  assert.ok(child.pid !== undefined);
  return child.pid;
}

test("a listener that hears only silence, and is still running, fails the doctor row naming its node and the grant", async () => {
  const checks = await doctorChecks({}, dependencies({ listener: stateFile("silent", process.pid) }).deps);
  const row = checks.find(({ name }) => name === "voice listener microphone");
  assert.ok(row !== undefined);
  assert.equal(row.ok, false);
  assert.equal(row.detail, `the listener (${LISTENER}) hears only digital silence: macOS has not granted it the microphone, or its input device sends no sound`);
  assert.equal(row.fix, `System Settings › Privacy & Security › Microphone: turn on node (${LISTENER}). If it is not listed, run \`atomaut stop listener; atomaut start listener\` with the Mac unlocked and allow the prompt`);
});

/** The voice listener's doctor row, for a listener that wrote `listener`, or none. */
const listenerRow = async (listener?: MicrophoneState) => {
  const checks = await doctorChecks({}, dependencies({ listener }).deps);
  return checks.find(({ name }) => name === "voice listener microphone");
};

test("a listener that hears passes, one that heard only silence and is gone passes with that said, and none yet passes", async () => {
  const hearing = await listenerRow(stateFile("hearing", process.pid));
  assert.deepEqual([hearing?.ok, hearing?.detail], [true, `the listener (${LISTENER}) hears the microphone`]);
  const gone = await listenerRow(stateFile("silent", endedPid()));
  assert.deepEqual([gone?.ok, gone?.detail], [true, "the last listener heard only silence; it is not running"]);
  const goneHearing = await listenerRow(stateFile("hearing", endedPid()));
  assert.equal(goneHearing?.detail, `the last listener (${LISTENER}) heard the microphone; it is not running`);
  const none = await listenerRow();
  assert.deepEqual([none?.ok, none?.detail, none?.fix], [true, "the listener service has not opened the microphone yet", null]);
});

/** The voice helper's doctor row, for a helper that runs as `running` says. */
const helperRow = async (running: FakeHelperOptions) => {
  const checks = await doctorChecks({ capture: "helper" }, withHelper({ running }).world);
  return checks.find(({ name }) => name === "voice helper");
};

/** Doctor over a Mac with the voice helper: `built` says whether the app is there, `codesign` what verifying it answers, `running` a helper that is, and `listener` what the listener wrote. */
function withHelper({ built = true, codesign = 0, running, listener }: WithHelperOptions = {}) {
  const stateDirectory = shortDirectory("vhd-");
  const home = "/Users/me";
  const app = helperAppAt(home);
  const helper = new FakeHelper(join(stateDirectory, "voice", "helper.sock"), running);
  if (running !== undefined) helper.start();
  if (listener !== undefined) {
    mkdirSync(join(stateDirectory, "voice"), { recursive: true });
    writeFileSync(join(stateDirectory, "voice", "microphone.json"), JSON.stringify(listener));
  }
  const ran: string[] = [];
  const base = dependencies({});
  const world = fakePluginDependencies({
    ...base.deps, env: { HOME: home, PATH: "" }, stateDir: stateDirectory, mode: (path) => (path === app && built ? 0o755 : null),
    readFile: (path) => readFileSync(path, "utf8"),
    execAsync: async (file, commandArguments) => {
      ran.push([file, ...commandArguments].join(" "));
      return { status: file === "codesign" ? codesign : 99, stdout: "", stderr: codesign === 0 ? "" : "code object is not signed at all\n" };
    },
  });
  return { world, ran, app, stateDir: stateDirectory };
}

test("HEY-72: with the voice helper doctor shows the helper's row and not ffmpeg's, the microphone's or the player's, which the plugin no longer uses", async () => {
  const { world, ran, app } = withHelper();
  const checks = await doctorChecks({ capture: "helper" }, world);
  assert.deepEqual(checks.map(({ name, ok }) => [name, ok]), [["voice Whisper", true], ["voice Kokoro", true], ["voice helper", true], ["voice listener microphone", true]]);
  assert.deepEqual(ran, [`codesign --verify --strict ${app}`], "ffmpeg is never run");
  assert.equal(checks[2].detail, `${app} is built and signed; it is not running, and starts when the listener or a reply needs it`);
});

test("HEY-72: with ffmpeg there is no voice helper row", async () => {
  const checks = await doctorChecks({}, dependencies().deps);
  assert.equal(checks.some(({ name }) => name === "voice helper"), false);
});

test("HEY-72: an app that is not built, or whose signature does not verify, fails the helper's row and says to run build.sh", async () => {
  const missingChecks = await doctorChecks({ capture: "helper" }, withHelper({ built: false }).world);
  const missing = missingChecks.find(({ name }) => name === "voice helper");
  assert.deepEqual([missing?.ok, missing?.detail, missing?.fix], [false, `${helperAppAt("/Users/me")} is not there`, "build and sign it on this Mac: sh plugins/voice/helper/build.sh"]);
  const unsignedChecks = await doctorChecks({ capture: "helper" }, withHelper({ codesign: 1 }).world);
  const unsigned = unsignedChecks.find(({ name }) => name === "voice helper");
  assert.deepEqual([unsigned?.ok, unsigned?.detail], [false, `${helperAppAt("/Users/me")} does not pass codesign --verify: code object is not signed at all`]);
});

test("HEY-72: a helper that runs says its protocol and the microphone's state; one that is denied the microphone, or of another protocol, fails", async () => {
  const running = await helperRow({});
  assert.deepEqual([running?.ok, running?.detail], [true, "the helper runs (protocol 3) and the microphone is granted"]);
  const denied = await helperRow({ microphone: "denied" });
  assert.deepEqual([denied?.ok, denied?.detail, denied?.fix], [false, "macOS has denied the microphone to the voice helper", "System Settings › Privacy & Security › Microphone: turn on VoiceHelper"]);
  const old = await helperRow({ version: 9 });
  assert.deepEqual([old?.ok, old?.detail], [false, "the running helper speaks protocol 9, and this plugin 3"]);
});

test("HEY-72: a listener that hears only silence through the helper is told to turn on VoiceHelper, by its path, and not node", async () => {
  const app = helperAppAt("/Users/me");
  const listener: MicrophoneState = { state: "silent", binary: app, pid: process.pid, at: "2026-12-15T07:00:00.000Z" };
  const checks = await doctorChecks({ capture: "helper" }, withHelper({ listener }).world);
  const row = checks.find(({ name }) => name === "voice listener microphone");
  assert.equal(row?.ok, false);
  assert.equal(row?.detail, `the listener (${app}) hears only digital silence: macOS has not granted it the microphone, or its input device sends no sound`);
  assert.match(row?.fix ?? "", new RegExp(String.raw`^System Settings › Privacy & Security › Microphone: turn on VoiceHelper \(${app.replaceAll("(", String.raw`\(`)}\)\.`));
});

test("HEY-72: a state folder whose helper socket could never be bound is one failed row naming the path, not a crash", async () => {
  const long = fakePluginDependencies({ ...dependencies().deps, env: { HOME: "/Users/me" }, stateDir: `/${"a".repeat(110)}` });
  const checks = await doctorChecks({ capture: "helper" }, long);
  assert.deepEqual(checks.map(({ name, ok }) => [name, ok]), [["voice helper", false]]);
  assert.match(checks[0].detail, /over the 103 macOS allows/);
});

test("HEY-72: a failure of the ffmpeg rows is still doctor's to show, and is not relabelled as the voice helper's", async () => {
  const world = dependencies();
  const broken = fakePluginDependencies({ ...world.deps, execAsync: async () => { throw new Error("spawn EMFILE"); } });
  await assert.rejects(doctorChecks({}, broken), /spawn EMFILE/);
});
