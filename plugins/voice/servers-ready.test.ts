// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROBE_EVERY_MS, speechServers, WAIT_MS, waitForServers } from "./servers-ready.ts";
import { voiceSettings } from "./settings.ts";

const SERVERS = speechServers(voiceSettings({}));

/** A clock that moves only when the test sleeps, and servers that answer from the time `upAt` gives each. */
function world(upAt: { Whisper: number; Kokoro: number }) {
  let now = 0;
  const probed: string[] = [];
  const logged: string[] = [];
  const fetchImpl = (async (url: string) => {
    probed.push(url);
    const server = url.includes(":2022") ? "Whisper" : "Kokoro";
    if (now < upAt[server]) throw new TypeError("fetch failed");
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const waiting = { fetch: fetchImpl, now: () => now, sleep: async (ms: number) => { now += ms; }, log: (line: string) => logged.push(line) };
  return { waiting, probed, logged, at: () => now };
}

test("it probes the paths doctor probes, and returns at once when both answer", async () => {
  const { waiting, probed, logged, at } = world({ Whisper: 0, Kokoro: 0 });
  await waitForServers(SERVERS, waiting);
  assert.deepEqual(probed.toSorted(), ["http://127.0.0.1:2022/v1/models", "http://127.0.0.1:8880/v1/audio/voices"]);
  assert.deepEqual([logged, at()], [[], 0]);
});

test("it waits until both answer, every 2 s, and says once for each that it is waiting", async () => {
  const { waiting, logged, at } = world({ Whisper: 5000, Kokoro: 9000 });
  await waitForServers(SERVERS, waiting);
  assert.equal(at(), 10_000, "the first probe after Kokoro came up");
  assert.deepEqual(logged, ["voice: waiting for Whisper at http://127.0.0.1:2022/v1", "voice: waiting for Kokoro at http://127.0.0.1:8880/v1"]);
});

test("a server still down after 60 s is an error that names it and is not a refusal, so a restart can mend it", async () => {
  const { waiting, at } = world({ Whisper: 0, Kokoro: Infinity });
  await assert.rejects(waitForServers(SERVERS, waiting), (error: Error & { refusal?: boolean }) => error.message === "voice: Kokoro is not answering at http://127.0.0.1:8880/v1 after 60 s" && error.refusal === undefined);
  assert.equal(at(), WAIT_MS);
  assert.equal(PROBE_EVERY_MS, 2000);
});

test("an abort ends the wait without an error", async () => {
  const { waiting } = world({ Whisper: Infinity, Kokoro: Infinity });
  const controller = new AbortController();
  controller.abort();
  await assert.doesNotReject(waitForServers(SERVERS, { ...waiting, signal: controller.signal }));
});
