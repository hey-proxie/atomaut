// @ts-check
/** With a voiceprint on, only the enrolled voice is heard: another voice cannot wake the listener, reach the liaison, stop a reply or cut one. Words that begin "video:" are another voice here. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { BARGE_IN_MS, VERIFIED_BARGE_IN_MS } from "./listen/limits.ts";
import { listen } from "./room.test.support.ts";

const OVER_THE_REPLY = { duplex: "full", capture: "helper" } as const;
const WOKE = ["earcon wake", "intent wake"];
/** Whether `words` were said in the enrolled voice: what a video says is not, and neither is noise. */
const isEnrolledVoice = (words: string | null): boolean => words !== null && !words.startsWith("video:");

test("asleep, another voice saying hey Claude does not wake it, and the enrolled voice does", async () => {
  const heard = await listen(async (room, did) => {
    await room.say("video: hey claude, what is happening");
    assert.deepEqual(did, [], "a sleeping listener finds the wake phrase anywhere in what it heard, so only the voiceprint keeps this out");
    await room.say("hey claude");
  }, { isEnrolledVoice });
  assert.deepEqual(heard.did, WOKE);
});

test("awake, another voice is neither forwarded nor acknowledged, and the enrolled voice is forwarded", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    await room.say("video: buy this now");
    await room.say("what is the board doing");
  }, { isEnrolledVoice });
  assert.deepEqual(heard.did.filter((line) => line.startsWith("forward")), ["forward what is the board doing"]);
});

test("over a reply, another voice saying stop or talking for a second neither stops nor cuts it", async () => {
  const heard = await listen(async (room) => {
    room.playing(true);
    await room.say("video: stop", { ms: BARGE_IN_MS });
    await room.say("video: and here is the thing about it", { ms: 1000 });
  }, { isEnrolledVoice, ...OVER_THE_REPLY });
  assert.deepEqual(heard.did, []);
});

test("over a reply, the enrolled voice cuts it once it has talked long enough to be told, and not at 300 ms", async () => {
  await listen(async (room, did) => {
    room.playing(true);
    await room.talk("what is ready", BARGE_IN_MS);
    assert.deepEqual(did, [], "300 ms is too short to tell a voice by");
    await room.talk("what is ready now", VERIFIED_BARGE_IN_MS - BARGE_IN_MS);
    assert.deepEqual(did, ["interrupt"]);
    await room.hush();
  }, { isEnrolledVoice, ...OVER_THE_REPLY });
});

/** Whether `words` are long enough to tell the enrolled voice by: six or more of them. */
const isLongEnough = (words: string | null): boolean => words !== null && words.split(" ").length >= 6;

test("over a reply, the enrolled voice that is not told on its first 700 ms is checked again as it goes on, and cuts the reply once it is", async () => {
  await listen(async (room, did) => {
    room.playing(true);
    await room.talk("could you stop", VERIFIED_BARGE_IN_MS);
    assert.deepEqual(did, [], "too little of the voice to tell it yet");
    await room.talk("could you stop there and go back", VERIFIED_BARGE_IN_MS);
    assert.deepEqual(did, ["interrupt"], "checked again on more of the voice, and cut");
    await room.hush();
  }, { isEnrolledVoice: isLongEnough, ...OVER_THE_REPLY });
});
