// @ts-check
/** The listener's state machine, with no microphone and no endpoint: frames are made here, and each utterance's loudness says which words Whisper "hears" in it. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { createLedger } from "../../../src/messaging/ledger/ledger.ts";
import { createIntentHandler } from "../../../src/messaging/listen/intent.ts";
import type { TextCarrier } from "../index.types.ts";
import { FRAME_MS } from "./levels.ts";
import { TALKED_OVER } from "./listen/forwarding.ts";
import { ASLEEP_MAX_UTTERANCE_MS, BARGE_IN_MS, ECHO_TAIL_MS, isPastAsleepCap, SHORT_UTTERANCE_MS } from "./listen/limits.ts";
import { listen, withFront } from "./room.test.support.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-listen-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const WOKE = ["earcon wake", "intent wake"];
const SLEPT = ["earcon sleep", "intent sleep"];

test("a pause of a second in the middle of a sentence does not cut it: the sentence is forwarded once, as one message", async () => {
  const { did } = await listen(async (room) => {
    await room.say("hey claude");
    await room.talk("is that a reason why you're not very responsive", 1500);
    await room.quiet(1000);
    await room.talk("is that a reason why you're not very responsive to me?", 600);
    await room.hush();
  });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward is that a reason why you're not very responsive to me?"]);
});

test("asleep, hey Claude, a pause for breath, then a question is one utterance that wakes it and forwards the question", async () => {
  const { did } = await listen(async (room) => {
    await room.talk("hey claude, what is the board doing", 600);
    await room.hush();
  });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward what is the board doing"]);
});

test("asleep, hey Claude and a question said in one breath, longer than a short phrase, still wakes it and forwards the question", async () => {
  const { did } = await listen(async (room) => {
    await room.say("hey claude, what is the board doing on the auth ticket today", { ms: SHORT_UTTERANCE_MS + 1500 });
  });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward what is the board doing on the auth ticket today"]);
});

test("asleep, hey Claude with a question plays no wake cue: the question's acknowledgement answers it", async () => {
  const { did } = await listen(async (room) => {
    await room.say("hey claude, what is ready");
  });
  assert.ok(!did.includes("earcon wake"), did.join(", "));
});

test("endSilenceMs is the pause that ends an utterance: at 700 ms the same sentence is cut in two, as it was before it was a setting", async () => {
  const { did } = await listen(async (room) => {
    await room.say("hey claude");
    await room.talk("is that a reason why you're not very responsive", 1500);
    await room.quiet(1000);
    await room.talk("to me?", 600);
    await room.hush();
  }, { endSilenceMs: 700 });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward is that a reason why you're not very responsive", "forward to me?"]);
});

test("asleep, speech that is not the wake phrase is neither forwarded nor stored, and an utterance past ASLEEP_MAX_UTTERANCE_MS is not even transcribed", async () => {
  const heard = await listen(async (room) => {
    await room.say("the password is hunter2");
    await room.say("what is ready");
    await room.say("goodbye claude");
    await room.say("stop");
    await room.say("hey claude, this is a long chat about something else", { ms: ASLEEP_MAX_UTTERANCE_MS + 500 });
  });
  assert.deepEqual([heard.did, heard.accepted, heard.logged, heard.offset], [[], [], [], undefined]);
  assert.equal(heard.transcribed, 4);
});

test("hey Claude, under an alias too, wakes it, and the next utterance is forwarded", async () => {
  const heard = await listen(async (room) => {
    await room.say("Hey Cloud.");
    await room.say("What is ready for review?");
  });
  assert.deepEqual(heard.did, [...WOKE, "offset", "forward What is ready for review?"]);
  const [event] = heard.accepted;
  assert.deepEqual([event.from, event.kind, (event as TextCarrier).text], ["voice:room", "message", "What is ready for review?"]);
  assert.equal(heard.offset, event.id);
});

test("what follows the wake phrase in the same breath is the first utterance", async () => {
  const heard = await listen(async (room) => { await room.say("Hey Claude, what is ready?"); });
  assert.deepEqual(heard.did, ["intent wake", "offset", "forward what is ready?"]);
});

test("an event id is never one already used, across a restart and a clock that went back", async () => {
  const offset = Number.MAX_SAFE_INTEGER - 10;
  const heard = await listen(async (room) => {
    await room.say("hey claude one");
    await room.say("two");
  }, { offset });
  assert.deepEqual(heard.accepted.map(({ id }) => id - offset), [1, 2]);
});

test("a stop phrase over a playing reply kills it and interrupts the liaison, on headphones", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    room.playing(true);
    await room.say("tell me more");
    await room.say("Stop.");
  }, { duplex: "full" });
  assert.deepEqual(heard.did, [...WOKE, "interrupt", "intent stop", ...SLEPT], "other speech over the reply is dropped");
  assert.deepEqual(heard.accepted, []);
});

test("a spoken stop reaches core's intent handler, which interrupts the speech and the liaison's seat and ledgers the intent", async () => {
  const ledger = createLedger({ path: join(scratch, "ledger.jsonl"), now: Date.now });
  const core: string[] = [];
  const onIntent = createIntentHandler({
    provider: { interrupt: async () => { core.push("speech"); } }, ledger, log: () => {},
    interruptSeat: () => { core.push("seat"); return { outcome: "interrupted" }; },
  });
  await listen(async (room) => {
    await room.say("hey claude");
    room.playing(true);
    await room.say("claude stop");
  }, { duplex: "full", onIntent });
  assert.deepEqual(core, ["speech", "seat"]);
  assert.deepEqual(ledger.read().map((line) => [line.direction, line.kind, line.intent]), [["in", "intent", "wake"], ["in", "intent", "stop"], ["in", "intent", "sleep"]]);
});

test("over a playing reply too, only a short utterance is transcribed: a long one cannot be a stop phrase, asleep or awake", async () => {
  const heard = await listen(async (room) => {
    room.playing(true);
    await room.say("a long private conversation", { ms: SHORT_UTTERANCE_MS + 500 });
  }, { duplex: "full" });
  assert.deepEqual([heard.transcribed, heard.did], [0, []]);
});

test("half duplex: while a sound plays, and just after, the microphone's frames are discarded and nothing is transcribed", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    room.playing(true);
    await room.say("stop");
    await room.say("what the reply itself says");
    room.playing(false);
  });
  assert.deepEqual([heard.did, heard.accepted, heard.transcribed], [WOKE, [], 1]);
});

test("half duplex: once the sound has ended and its echo passed, it hears again", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    room.playing(true);
    await room.quiet(60);
    room.playing(false);
    await room.quiet(ECHO_TAIL_MS);
    await room.say("what is ready");
  });
  assert.deepEqual(heard.did.at(-1), "forward what is ready");
});

test("asleep, a stop phrase acts only while there is a reply to stop", async () => {
  const heard = await listen(async (room, did) => {
    room.queued(true);
    await room.say("stop");
    assert.deepEqual(did, ["interrupt", "intent stop"]);
    await room.say("stop");
  });
  assert.deepEqual(heard.did, ["interrupt", "intent stop"]);
});

test("a stop does not wait for a forward still in flight", async () => {
  const forwarded: PromiseWithResolvers<void> = Promise.withResolvers();
  const heard = await listen(async (room, did) => {
    await room.say("hey claude write the report");
    await room.say("stop");
    assert.deepEqual(did.slice(-4), ["interrupt", "intent stop", ...SLEPT], "the first message is still being forwarded");
    forwarded.resolve();
  }, { forward: () => forwarded.promise });
  assert.equal(heard.accepted.length, 1);
});

test("after a stop, talk in the room is not sent on: it waits for the wake phrase again", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude write the report");
    await room.say("stop");
    await room.say("I was talking to someone else");
    await room.say("hey claude");
    await room.say("carry on");
  });
  assert.deepEqual(heard.accepted.map((event) => (event as TextCarrier).text), ["write the report", "carry on"]);
});

test("goodbye Claude puts it to sleep, and what is said afterwards is dropped", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    await room.say("Goodbye, Claude.");
    await room.say("a private remark");
  });
  assert.deepEqual(heard.did, [...WOKE, "interrupt", "intent stop", "earcon bye", "intent sleep"]);
});

test("stop listening over a reply stops the reply and puts it to sleep, so the room is not heard until hey Claude", async () => {
  const said = ["stop listening", "a private remark", "hey claude"];
  const heard = await listen(async (room) => { await room.say("hey claude"); room.queued(true); for (const words of said) await room.say(words); });
  assert.deepEqual(heard.did, [...WOKE, "interrupt", "intent stop", "earcon bye", "intent sleep", ...WOKE]);
});

test("it goes back to sleep after the quiet the project set, which a reply being spoken does not count towards", async () => {
  await listen(async (room, did) => {
    await room.say("hey claude");
    room.queued(true);
    await room.quiet(3000);
    room.queued(false);
    await room.quiet(1000);
    assert.deepEqual(did, WOKE);
    await room.quiet(1200);
    assert.deepEqual(did, [...WOKE, "earcon sleep", "intent sleep"]);
    await room.say("a private remark");
    assert.equal(did.length, 4);
  }, { sleepAfterSeconds: 2 });
});

test("an utterance Whisper hears no speech in does nothing", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    await room.say(null);
  });
  assert.deepEqual(heard.did, WOKE);
});

test("what the classifier answers, such as a refusal, is spoken back and not forwarded", async () => {
  const heard = await listen(async (room) => { await room.say("hey claude my token is abc"); }, { reply: () => "That looks like a secret, so I did not keep it." });
  assert.deepEqual(heard.did, ["intent wake", "offset", "say That looks like a secret, so I did not keep it."]);
});

test("a forward that fails is logged, and the listener goes on", async () => {
  let calls = 0;
  const heard = await listen(async (room) => {
    await room.say("hey claude one");
    await room.say("two");
  }, { forward: () => { calls += 1; throw new Error("the queue would not load"); } });
  assert.equal(calls, 2);
  assert.deepEqual(heard.logged.filter((line) => line.includes("failed")), ["voice: forwarding a message failed: the queue would not load", "voice: forwarding a message failed: the queue would not load"]);
});

const OVER_THE_REPLY = { duplex: "full", capture: "helper" } as const;

test("HEY-72 barge-in: talking over a playing reply for 300 ms cuts it at once, before the utterance ends, and sends no stop intent", async () => {
  const heard = await listen(async (room, did) => {
    room.playing(true);
    await room.talk("what is ready", BARGE_IN_MS);
    assert.deepEqual(did, ["interrupt"], "cut while the person is still talking");
    await room.hush();
    assert.deepEqual(did, ["interrupt"], "asleep, what was said after the cut is not forwarded and is no intent");
  }, OVER_THE_REPLY);
  assert.deepEqual([heard.did, heard.accepted], [["interrupt"], []]);
});

test("HEY-72 barge-in: 270 ms is not enough, and the reply plays on", async () => {
  const heard = await listen(async (room, did) => {
    room.playing(true);
    await room.talk("a cough", BARGE_IN_MS - FRAME_MS);
    await room.hush();
    assert.deepEqual(did, []);
  }, OVER_THE_REPLY);
  assert.deepEqual(heard.did, []);
});

test("HEY-72 barge-in: awake, what was said over the reply is then heard as any utterance is, and forwarded once, after the cut", async () => {
  const heard = await listen(async (room, did) => {
    await room.say("hey claude");
    room.playing(true);
    await room.talk("and the second one", 600);
    assert.deepEqual(did.slice(-1), ["interrupt"]);
    await room.hush();
  }, OVER_THE_REPLY);
  assert.deepEqual(heard.did, [...WOKE, "interrupt", "offset", `forward ${TALKED_OVER} and the second one`], "marked as said over the reply, so the liaison knows it was cut");
});

test("HEY-72 barge-in: a stop phrase said over the reply, long enough to cut it, also sends the stop intent, awake or asleep", async () => {
  const awake = await listen(async (room) => {
    await room.say("hey claude");
    room.playing(true);
    await room.say("claude stop", { ms: 600 });
  }, OVER_THE_REPLY);
  assert.deepEqual(awake.did, [...WOKE, "interrupt", "interrupt", "intent stop", ...SLEPT]);
  const asleep = await listen(async (room) => {
    room.playing(true);
    await room.say("stop", { ms: 600 });
  }, OVER_THE_REPLY);
  assert.deepEqual(asleep.did, ["interrupt", "interrupt", "intent stop"], "the cut already emptied the queue, and the person's stop is still the liaison's");
});

test("HEY-72 barge-in: a stop phrase shorter than 300 ms is still a stop, by the path it always had", async () => {
  const heard = await listen(async (room) => {
    room.playing(true);
    await room.say("stop", { ms: BARGE_IN_MS - FRAME_MS });
  }, OVER_THE_REPLY);
  assert.deepEqual(heard.did, ["interrupt", "intent stop"]);
});

test("HEY-72 barge-in: one utterance cuts once, and the next one over the next reply cuts again", async () => {
  const heard = await listen(async (room) => {
    room.playing(true);
    await room.say("first", { ms: 1500 });
    room.playing(true);
    await room.say("second", { ms: 1500 });
  }, OVER_THE_REPLY);
  assert.deepEqual(heard.did, ["interrupt", "interrupt"]);
});

test("HEY-72 barge-in: it needs the helper's capture and full duplex: with ffmpeg, or in half duplex, talking over a reply cuts nothing", async () => {
  for (const settings of [{ duplex: "full", capture: "ffmpeg" }, { duplex: "half", capture: "helper" }] as const) {
    const heard = await listen(async (room) => {
      room.playing(true);
      await room.say("what is ready", { ms: 1500 });
    }, settings);
    assert.deepEqual(heard.did, [], JSON.stringify(settings));
  }
});

test("HEY-72 barge-in: a reply that ended while the person went on talking is not cut again, and what they said is not lost", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    room.playing(true);
    await room.talk("tell me more", 200);
    room.playing(false);
    await room.talk("about that", 400);
    await room.hush();
  }, OVER_THE_REPLY);
  assert.deepEqual(heard.did, [...WOKE, "offset", "forward about that"], "no interrupt: nothing was left to cut, and the utterance is forwarded (the room's loudest words are what the fake Whisper hears)");
});

test("HEY-72 barge-in: the ticket's number, 300 ms of voiced speech, and not whatever the constant says", () => {
  assert.equal(BARGE_IN_MS, 300);
  assert.equal(BARGE_IN_MS / FRAME_MS, 10);
});

test("asleep, talk in the room before hey Claude in the same utterance still wakes it, and only what follows the wake phrase is forwarded", async () => {
  const { did } = await listen(async (room) => {
    await room.say("come on then. hey claude, what is the board doing", { ms: SHORT_UTTERANCE_MS + 1500 });
  });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward what is the board doing"]);
});

test("asleep, an utterance of exactly ASLEEP_MAX_UTTERANCE_MS is still heard, and one a millisecond longer is not", () => {
  assert.equal(isPastAsleepCap(ASLEEP_MAX_UTTERANCE_MS), false);
  assert.equal(isPastAsleepCap(ASLEEP_MAX_UTTERANCE_MS + 1), true);
});

test("quick end: after a short pause, a finished sentence ends the turn at once and is transcribed only once", async () => {
  const heard = await listen(async (room) => {
    await room.say("hey claude");
    await room.talk("what is the board doing?", 900);
    await room.quiet(700);
  }, { endSilenceMs: 3000 });
  assert.ok(heard.did.includes("forward what is the board doing?"), heard.did.join(", "));
  assert.equal(heard.transcribed, 2, "hey claude once, the question once: its quick-end transcript was kept");
});

test("quick end: a sentence that trails off is not ended by the short pause, and the person can carry on", async () => {
  const { did } = await listen(async (room, seen) => {
    await room.say("hey claude");
    await room.talk("can you check the deploy and", 900);
    await room.quiet(700);
    assert.ok(seen.every((line) => !line.startsWith("forward")), "not ended on the short pause");
    await room.hush();
  }, { endSilenceMs: 3000 });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward can you check the deploy and"]);
});

test("quick end: quickEndMs 0 waits for the full pause", async () => {
  const { did } = await listen(async (room, seen) => {
    await room.say("hey claude");
    await room.talk("what is ready?", 900);
    await room.quiet(700);
    assert.ok(seen.every((line) => !line.startsWith("forward")), "nothing forwarded before endSilenceMs");
    await room.hush();
  }, { endSilenceMs: 3000, quickEndMs: 0 });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward what is ready?"]);
});

test("with a voice front, its sentence is said first, and the liaison is given what the front passes on, unchanged: a question, not small talk, and anything the front gave nothing for, as said", async () => {
  const cases = [["what is the board doing", { say: "Let me check.", pass: true }], ["thanks, nice one", { say: "You're welcome.", pass: false }], ["what is the board doing", { say: "", pass: true }]] as const;
  const seen: unknown[] = [];
  for (const [said, answer] of cases) seen.push(await withFront(said, answer));
  assert.deepEqual(seen, [
    { front: ["asked what is the board doing", "says Let me check."], forwarded: ["forward what is the board doing"] },
    { front: ["asked thanks, nice one", "says You're welcome. alone"], forwarded: [] },
    { front: ["asked what is the board doing"], forwarded: ["forward what is the board doing"] },
  ]);
});

test("a new release waits for a quiet moment: awake the listener is never asked and hears the whole question; once asleep and quiet it ends", async () => {
  let isReplaced = false;
  const log = { lines: [] as string[] };
  const { did, endedByItself } = await listen(async (room, lines) => {
    log.lines = lines;
    await room.say("hey claude");
    isReplaced = true;
    await room.talk("what is the board doing", 600);
    await room.hush();
    await room.quiet(2500);
  }, { sleepAfterSeconds: 1, endWhenQuiet: () => { log.lines.push("asked"); return isReplaced; } });
  assert.deepEqual(did.filter((line) => line.startsWith("forward")), ["forward what is the board doing"], "the question said after the release was replaced is still heard");
  const awake = did.slice(did.indexOf("intent wake"), did.indexOf("intent sleep"));
  assert.equal(awake.includes("asked"), false, `never asked while awake: ${did.join(", ")}`);
  assert.deepEqual(did.slice(did.indexOf("intent sleep") + 1), ["asked"], "asleep, it ends at the first quiet moment once the release is replaced");
  assert.equal(endedByItself, true);
});

test("asleep and quiet with the release unchanged, the listener is asked and keeps listening", async () => {
  const { did, endedByItself } = await listen(async (room) => {
    await room.quiet(500);
    await room.say("hey claude");
  }, { endWhenQuiet: () => false });
  assert.equal(endedByItself, false);
  assert.ok(did.includes("intent wake"), did.join(", "));
});
