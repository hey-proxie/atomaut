// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { voiceSettings } from "../settings.ts";
import { didServersAnswer, PATIENCE_MS, PROBE_EVERY_MS, SLOW_PROBE_EVERY_MS, speechServers } from "./servers-ready.ts";
import type { UpAt } from "./servers-ready.types.ts";

const SERVERS = speechServers(voiceSettings({}));

/** A clock that moves only when the test sleeps, and servers that answer from the time `upAt` gives each. */
function world(upAt: UpAt) {
  let now = 0;
  const probed: string[] = [];
  const logged: string[] = [];
  const fetchImpl = (async (url: string) => {
    probed.push(url);
    const server = url.includes(":2022") ? "Whisper" : "Kokoro";
    if (now < upAt[server]) throw new TypeError("fetch failed");
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const waiting = { fetch: fetchImpl, now: () => now, sleep: async (ms: number) => { now += ms; }, log: (line: string) => { logged.push(line); } };
  return { waiting, probed, logged, at: () => now };
}

test("it probes the paths doctor probes, and returns at once when both answer", async () => {
  const { waiting, probed, logged, at } = world({ Whisper: 0, Kokoro: 0 });
  await didServersAnswer(SERVERS, waiting);
  assert.deepEqual(probed.toSorted((first, second) => (first < second ? -1 : Number(first > second))), ["http://127.0.0.1:2022/v1/models", "http://127.0.0.1:8880/v1/audio/voices"]);
  assert.deepEqual([logged, at()], [[], 0]);
});

test("it waits until both answer, every 2 s, and says once for each that it is waiting", async () => {
  const { waiting, logged, at } = world({ Whisper: 5000, Kokoro: 9000 });
  await didServersAnswer(SERVERS, waiting);
  assert.equal(at(), 10_000, "the first probe after Kokoro came up");
  assert.deepEqual(logged, ["voice: waiting for Whisper at http://127.0.0.1:2022/v1", "voice: waiting for Kokoro at http://127.0.0.1:8880/v1"]);
});

const HOUR_MS = 3_600_000;
const URLS = { Whisper: "http://127.0.0.1:2022/v1", Kokoro: "http://127.0.0.1:8880/v1" };
const waitingFor = (name: keyof typeof URLS) => `voice: waiting for ${name} at ${URLS[name]}`;
const closedFor = (name: keyof typeof URLS) => `voice: ${name} is not answering at ${URLS[name]}; the microphone stays closed until it does`;

test("HEY-296: servers down for an hour are waited for, each said once to be down, and once that they answer again", async () => {
  const { waiting, logged, at } = world({ Whisper: HOUR_MS, Kokoro: HOUR_MS });
  assert.equal(await didServersAnswer(SERVERS, waiting), true);
  assert.ok(at() >= HOUR_MS && at() < HOUR_MS + SLOW_PROBE_EVERY_MS);
  assert.deepEqual(logged, [waitingFor("Whisper"), waitingFor("Kokoro"), closedFor("Whisper"), closedFor("Kokoro"), "voice: the speech servers answer; opening the microphone"]);
});

test("HEY-296: the servers are asked every 2 s for the first minute, then every 30 s", async () => {
  const { waiting, at } = world({ Whisper: 0, Kokoro: PATIENCE_MS + 2 * SLOW_PROBE_EVERY_MS });
  const askedAt: number[] = [];
  await didServersAnswer(SERVERS, { ...waiting, fetch: (async (url: string) => { if (url.includes(":8880")) askedAt.push(at()); return waiting.fetch(url); }) as typeof fetch });
  const gaps = askedAt.slice(1).map((time, index) => time - askedAt[index]);
  assert.deepEqual(gaps, [...Array.from({ length: PATIENCE_MS / PROBE_EVERY_MS }, () => PROBE_EVERY_MS), SLOW_PROBE_EVERY_MS, SLOW_PROBE_EVERY_MS]);
});

test("HEY-296: a stop in the middle of a 30 s pause ends the wait within a second", async () => {
  const { waiting, at } = world({ Whisper: Infinity, Kokoro: Infinity });
  const controller = new AbortController();
  const stopAt = PATIENCE_MS + SLOW_PROBE_EVERY_MS / 2;
  const sleep = async (ms: number) => {
    await waiting.sleep(ms);
    if (at() >= stopAt) controller.abort();
  };
  assert.equal(await didServersAnswer(SERVERS, { ...waiting, sleep, signal: controller.signal }), false);
  assert.equal(at(), stopAt);
});

test("HEY-296: a replaced release ends the wait, so the listener starts again on the new one", async () => {
  const { waiting, at } = world({ Whisper: Infinity, Kokoro: Infinity });
  assert.equal(await didServersAnswer(SERVERS, { ...waiting, endWhenQuiet: () => at() >= HOUR_MS }), false);
  assert.ok(at() < HOUR_MS + SLOW_PROBE_EVERY_MS);
});

test("an abort ends the wait without an error", async () => {
  const { waiting } = world({ Whisper: Infinity, Kokoro: Infinity });
  const controller = new AbortController();
  controller.abort();
  await assert.doesNotReject(didServersAnswer(SERVERS, { ...waiting, signal: controller.signal }));
});
