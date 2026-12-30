// @ts-check
/** HEY-230: with the helper no longer ducking other apps, a video's speech reaches the microphone loud. With no voiceprint, the listener hears it as the person's; these tests pin what that does, and the log lines that show it. Words that begin "video:" are what another app plays. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { BARGE_IN_MS } from "./listen/limits.ts";
import { listen } from "./room.test.support.ts";

const OVER_THE_REPLY = { duplex: "full", capture: "helper" } as const;
const FORWARDED_LINE = /^voice: forwarded an utterance voiced for \d+\.\d s \(-\d+ dBFS\)$/;
const CUT_LINE = /^voice: talk over a playing sound for \d+ ms cut it \(-\d+ dBFS\)$/;

test("HEY-230 awake, with no voiceprint, a video's speech is forwarded as the person's and keeps the listener awake", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    for (let turn = 0; turn < 3; turn += 1) await room.say(`video: and then the story goes on ${turn}`);
  }, { sleepAfterSeconds: 3 });
  assert.deepEqual(heard.did.filter((line) => line.startsWith("forward")), [0, 1, 2].map((turn) => `forward video: and then the story goes on ${turn}`));
  assert.equal(heard.did.some((line) => line.includes("sleep")), false, "each utterance of the video restarted the time to sleep, which is shorter than the three together");
  assert.equal(heard.logged.filter((line) => FORWARDED_LINE.test(line)).length, 3);
});

test("HEY-230 the forwarded line holds a length and a level and none of the words", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    await room.say("video: a secret password", { ms: 1200 });
  });
  assert.equal(heard.logged.length, 1);
  assert.match(heard.logged[0] ?? "", FORWARDED_LINE);
  assert.match(heard.logged[0] ?? "", /voiced for 1\.2 s/);
  assert.doesNotMatch(heard.logged.join("\n"), /secret|password|video/);
});

for (const awake of [false, true]) {
  test(`HEY-230 ${awake ? "awake" : "asleep"}, with no voiceprint, a video's speech cuts a reply after ${BARGE_IN_MS} ms, and the cut is logged`, async () => {
    const heard = await listen(async (room, did) => {
      if (awake) await room.say("hey claude");
      const before = did.length;
      room.playing(true);
      await room.talk("video: and here is the thing about it", BARGE_IN_MS - 90);
      assert.deepEqual(did.slice(before), [], "not yet 300 ms");
      await room.talk("video: and here is the thing about it", 90 + 30);
      assert.deepEqual(did.slice(before), ["interrupt"]);
      await room.hush();
    }, OVER_THE_REPLY);
    assert.equal(heard.logged.filter((line) => CUT_LINE.test(line)).length, 1);
    assert.match(heard.logged.find((line) => CUT_LINE.test(line)) ?? "", /for (3[0-9]{2}|4[0-9]{2}) ms cut it/);
    assert.doesNotMatch(heard.logged.join("\n"), /video|thing/);
  });
}

/** Whether `words` are the enrolled person's: anything but a video's voice. */
const isEnrolledVoice = (words: string | null): boolean => words !== null && !words.startsWith("video:");

test("HEY-230 with a voiceprint on, the same speech neither forwards nor cuts a reply, and nothing is logged", async () => {
  const heard = await listen(async (room, did) => {
    await room.say("hey claude");
    await room.say("video: and then the story goes on");
    room.playing(true);
    await room.say("video: and here is the thing about it", { ms: 1500 });
    assert.deepEqual(did.filter((line) => line === "interrupt" || line.startsWith("forward")), []);
  }, { isEnrolledVoice, ...OVER_THE_REPLY });
  assert.deepEqual(heard.logged, []);
});

test("HEY-230 asleep, a video's speech that cut nothing leaves no line in the log", async () => {
  const heard = await listen(async (room, did) => {
    await room.say("video: and then the story goes on", { ms: 3000 });
    assert.deepEqual(did, []);
  });
  assert.deepEqual(heard.logged, []);
});
