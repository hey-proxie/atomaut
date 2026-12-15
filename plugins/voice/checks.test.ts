// @ts-check
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDeps } from "../../src/plugins/fakes/deps.ts";
import { doctorChecks } from "./index.ts";
import type { MicrophoneState } from "./microphone-state.ts";

type World = { down?: string[]; ffmpeg?: boolean; microphone?: boolean; silent?: boolean; players?: string[]; listener?: MicrophoneState };

const LISTENER = "/opt/homebrew/opt/node/bin/node";
const stateFile = (state: MicrophoneState["state"], pid: number): MicrophoneState => ({ state, binary: LISTENER, pid, at: "2026-12-15T07:00:00.000Z" });

const rows = async (world: World, settings = {}) => (await doctorChecks(settings, deps(world).deps)).map(({ name, ok, detail }) => ({ name, ok, detail }));
const failing = async (world: World, settings = {}) => (await rows(world, settings)).filter(({ ok }) => !ok).map(({ detail }) => detail);

function deps({ down = [], ffmpeg = true, microphone = true, silent = false, players = ["ffplay"], listener }: World = {}) {
  const ran: (readonly string[])[] = [];
  const asked: string[] = [];
  return {
    ran, asked,
    deps: fakePluginDeps({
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
      execAsync: async (_file, args) => {
        ran.push(args);
        const isVersion = args[0] === "-version";
        const status = !ffmpeg ? 127 : !isVersion && !microphone ? 1 : 0;
        const heard = silent && !isVersion ? "\u0000".repeat(96_000) : "bytes";
        return { status, stdout: status === 0 ? heard : "", stderr: "", spawnError: ffmpeg ? undefined : "ENOENT" };
      },
    }),
  };
}

test("all is well: each server answers, ffmpeg runs, the microphone records, the listener has not opened it yet and there is a player", async () => {
  const world = deps();
  const checks = await doctorChecks({}, world.deps);
  assert.deepEqual(checks.map(({ name, ok, fix }) => [name, ok, fix]), [
    ["voice Whisper", true, null], ["voice Kokoro", true, null], ["voice ffmpeg", true, null], ["voice microphone", true, null], ["voice listener microphone", true, null], ["voice player", true, null],
  ]);
  assert.deepEqual(world.asked.sort(), ["http://127.0.0.1:2022/v1/models", "http://127.0.0.1:8880/v1/audio/voices"]);
  assert.deepEqual(world.ran[1].slice(world.ran[1].indexOf("-i"), world.ran[1].indexOf("-ar")), ["-i", ":0", "-t", "3"], "three seconds of the microphone");
});

test("Whisper down is named, and Kokoro down is named, each alone", async () => {
  assert.deepEqual(await failing({ down: [":2022"] }), ["Whisper is not answering at http://127.0.0.1:2022/v1"]);
  assert.deepEqual(await failing({ down: [":8880"] }), ["Kokoro is not answering at http://127.0.0.1:8880/v1"]);
});

test("a missing ffmpeg, a microphone that cannot be opened and a missing player are each named", async () => {
  assert.deepEqual(await failing({ ffmpeg: false }), ["ffmpeg not found on PATH"]);
  assert.deepEqual(await failing({ microphone: false }, { inputDevice: 3 }), ["the microphone input :3 could not be opened"]);
  assert.deepEqual(await failing({ players: [] }), ["neither ffplay nor afplay is on PATH"]);
  assert.deepEqual(await failing({ players: ["afplay"] }), []);
});

test("a setting that would be refused is one failed row saying why, and nothing is probed", async () => {
  const world = deps();
  const checks = await doctorChecks({ sttUrl: "http://example.com/v1" }, world.deps);
  assert.deepEqual(checks.map(({ name, ok }) => [name, ok]), [["voice settings", false]]);
  assert.match(checks[0].detail, /voice: messaging\.sttUrl must be/);
  assert.deepEqual([world.asked, world.ran], [[], []]);
});

test("a microphone that gives only digital silence fails, naming the grant of the program that runs doctor", async () => {
  const checks = await doctorChecks({}, deps({ silent: true }).deps);
  const row = checks.find(({ name }) => name === "voice microphone");
  assert.equal(row?.ok, false);
  assert.equal(row?.detail, "the microphone input :0 gives only digital silence: macOS has not granted the microphone to the program that runs doctor (your terminal app)");
  assert.equal(row?.fix, "System Settings › Privacy & Security › Microphone: turn on your terminal app");
  assert.deepEqual(checks.filter(({ ok }) => !ok).map(({ name }) => name), ["voice microphone"], "nothing else is blamed");
});

test("a recording with one sample of sound is a microphone that hears, and an empty one is not opened", async () => {
  const world = deps();
  const noisy = fakePluginDeps({ ...world.deps, execAsync: async (_file, args) => ({ status: 0, stdout: args[0] === "-version" ? "ffmpeg" : `${"\u0000".repeat(95_999)}\u0001`, stderr: "" }) });
  assert.deepEqual((await doctorChecks({}, noisy)).filter(({ ok }) => !ok), []);
  assert.deepEqual(await failing({ microphone: false }), ["the microphone input :0 could not be opened"], "no output is not silence: it is a microphone that did not open");
});

/** The pid of a process that has ended: no pid a test makes up is certain to be free. */
function endedPid(): number {
  const child = spawnSync(process.execPath, ["-e", ""]);
  assert.ok(child.pid !== undefined);
  return child.pid;
}

test("a listener that hears only silence, and is still running, fails the doctor row naming its node and the grant", async () => {
  const [row] = (await doctorChecks({}, deps({ listener: stateFile("silent", process.pid) }).deps)).filter(({ name }) => name === "voice listener microphone");
  assert.equal(row.ok, false);
  assert.equal(row.detail, `the listener (${LISTENER}) hears only digital silence: macOS has not granted it the microphone`);
  assert.equal(row.fix, `System Settings › Privacy & Security › Microphone: turn on node (${LISTENER}). If it is not listed, run \`agent-org stop listener; agent-org start listener\` with the Mac unlocked and allow the prompt`);
});

test("a listener that hears passes, one that heard only silence and is gone passes with that said, and none yet passes", async () => {
  const listenerRow = async (listener?: MicrophoneState) => (await doctorChecks({}, deps({ listener }).deps)).find(({ name }) => name === "voice listener microphone");
  const hearing = await listenerRow(stateFile("hearing", process.pid));
  assert.deepEqual([hearing?.ok, hearing?.detail], [true, `the listener (${LISTENER}) hears the microphone`]);
  const gone = await listenerRow(stateFile("silent", endedPid()));
  assert.deepEqual([gone?.ok, gone?.detail], [true, "the last listener heard only silence; it is not running"]);
  assert.equal((await listenerRow(stateFile("hearing", endedPid())))?.detail, `the last listener (${LISTENER}) heard the microphone; it is not running`);
  const none = await listenerRow();
  assert.deepEqual([none?.ok, none?.detail, none?.fix], [true, "the listener service has not opened the microphone yet", null]);
});
