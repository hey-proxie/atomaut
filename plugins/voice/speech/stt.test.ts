// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeServers } from "../fakes/fake-servers.ts";
import { createTranscriber, spokenWordsOf, wavOf } from "./stt.ts";

test("an utterance is a mono 16 kHz WAV in memory", () => {
  const wav = Buffer.from(wavOf(Int16Array.of(1, -2, 3)));
  assert.equal(wav.toString("latin1", 0, 4) + wav.toString("latin1", 8, 16), "RIFFWAVEfmt ");
  assert.deepEqual([wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34), wav.readUInt32LE(40), wav.length], [1, 16_000, 16, 6, 50]);
  assert.deepEqual([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)], [1, -2, 3]);
});

test("it is posted to the server's transcriptions, and a redirect is refused so that the audio cannot follow one off this machine", async () => {
  const servers = fakeServers({ transcript: () => " What is ready? " });
  const heard = await createTranscriber({ url: "http://127.0.0.1:2022/v1", fetch: servers.fetch })(Int16Array.of(1));
  assert.equal(heard, "What is ready?");
  const [request] = servers.requests;
  assert.deepEqual([request.url, request.redirect, request.form?.get("model"), request.form?.get("response_format")], ["http://127.0.0.1:2022/v1/audio/transcriptions", "error", "whisper-1", "verbose_json"]);
  assert.equal((request.form?.get("file") as File).type, "audio/wav");
});

test("a server that does not answer with a transcription is a failure and not silence", async () => {
  const fetchImpl = (async () => new Response("no", { status: 500 })) as typeof fetch;
  await assert.rejects(createTranscriber({ url: "http://127.0.0.1:1/v1", fetch: fetchImpl })(Int16Array.of(1)), /answered 500/);
});

test("an answer that is not JSON is a failure that does not repeat what the server wrote, which may be what was said", async () => {
  const fetchImpl = (async () => new Response("my pin is 4471")) as typeof fetch;
  await assert.rejects(createTranscriber({ url: "http://127.0.0.1:1/v1", fetch: fetchImpl })(Int16Array.of(1)),
    (error: Error) => error.message === "the transcription server did not answer with JSON" && error.cause === undefined);
});

test("what Whisper writes over silence is not speech", () => {
  for (const text of ["", "  ", "...", "Thanks for watching!", "Thank you.", "you", "Bye.", "[BLANK_AUDIO]", "(music)"]) assert.equal(spokenWordsOf({ text }), null, JSON.stringify(text));
  assert.equal(spokenWordsOf({ text: "stop", segments: [{ no_speech_prob: 0.9 }, { no_speech_prob: 0.7 }] }), null, "every segment is probably no speech");
  assert.equal(spokenWordsOf({ text: "stop", segments: [{ no_speech_prob: 0.9 }, { no_speech_prob: 0.1 }] }), "stop");
  assert.equal(spokenWordsOf({ text: "thank you, ship it" }), "thank you, ship it");
});
