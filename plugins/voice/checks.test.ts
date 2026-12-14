// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDeps } from "../../src/plugins/fakes/deps.ts";
import { doctorChecks } from "./index.ts";

type World = { down?: string[]; ffmpeg?: boolean; microphone?: boolean; players?: string[] };

const rows = async (world: World, settings = {}) => (await doctorChecks(settings, deps(world).deps)).map(({ name, ok, detail }) => ({ name, ok, detail }));
const failing = async (world: World, settings = {}) => (await rows(world, settings)).filter(({ ok }) => !ok).map(({ detail }) => detail);

function deps({ down = [], ffmpeg = true, microphone = true, players = ["ffplay"] }: World = {}) {
  const ran: (readonly string[])[] = [];
  const asked: string[] = [];
  return {
    ran, asked,
    deps: fakePluginDeps({
      env: { PATH: "/usr/bin:/opt/bin" },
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
        return { status, stdout: status === 0 ? "bytes" : "", stderr: "", spawnError: ffmpeg ? undefined : "ENOENT" };
      },
    }),
  };
}

test("all is well: each server answers, ffmpeg runs, the microphone records and there is a player", async () => {
  const world = deps();
  const checks = await doctorChecks({}, world.deps);
  assert.deepEqual(checks.map(({ name, ok, fix }) => [name, ok, fix]), [
    ["voice Whisper", true, null], ["voice Kokoro", true, null], ["voice ffmpeg", true, null], ["voice microphone", true, null], ["voice player", true, null],
  ]);
  assert.deepEqual(world.asked.sort(), ["http://127.0.0.1:2022/v1/models", "http://127.0.0.1:8880/v1/audio/voices"]);
  assert.deepEqual(world.ran[1].slice(world.ran[1].indexOf("-i"), world.ran[1].indexOf("-ar")), ["-i", ":0", "-t", "1"], "one second of the microphone");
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
