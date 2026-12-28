// @ts-check
/** The listener with the turn model on (`turn-ask.ts`): the model, not the last word, decides whether a pause ends the turn. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { listen } from "./room.test.support.ts";
import { TURN_CHECK_MS } from "./turn-ask.ts";

const forwarded = (did: readonly string[]) => did.filter((line) => line.startsWith("forward"));

test("the model hears a finished turn: it ends after a short pause, long before endSilenceMs, and Whisper is not asked whether it reads as finished", async () => {
  const { did, transcribed } = await listen(async (room, seen) => {
    await room.say("hey claude");
    await room.talk("copy the command onto my clipboard", 900);
    await room.quiet(TURN_CHECK_MS + 200);
    assert.deepEqual(forwarded(seen), ["forward copy the command onto my clipboard"], "ended on the model's word");
  }, { endSilenceMs: 3000, quickEndMs: 1400, finishedTurn: async (words) => words === "hey claude" ? null : true });
  assert.ok(did.includes("turn asked copy the command onto my clipboard"), did.join(", "));
  assert.equal(transcribed, 2, "hey claude once, the request once: no quick-end transcript");
});

test("the model hears an unfinished turn: a sentence Whisper would read as finished still waits for endSilenceMs, so a pause for thought does not cut the person off", async () => {
  const { did } = await listen(async (room, seen) => {
    await room.say("hey claude");
    await room.talk("copy the command onto my.", 900);
    await room.quiet(2000);
    assert.deepEqual(forwarded(seen), [], "not ended at quickEndMs, although the words end in a full stop");
    await room.hush();
  }, { endSilenceMs: 3000, quickEndMs: 1400, finishedTurn: async () => false });
  assert.deepEqual(forwarded(did), ["forward copy the command onto my."]);
});

test("a model that gives no answer leaves the quick end of the transcript to decide, as with the model off", async () => {
  const { did } = await listen(async (room) => {
    await room.say("hey claude");
    await room.talk("what is the board doing?", 900);
    await room.quiet(1600);
  }, { endSilenceMs: 3000, quickEndMs: 1400, finishedTurn: async () => null });
  assert.deepEqual(forwarded(did), ["forward what is the board doing?"]);
});

test("the model is asked once a pause, and again when the person speaks into the pause", async () => {
  const { did } = await listen(async (room) => {
    await room.say("hey claude");
    await room.talk("open the next ticket", 900);
    await room.quiet(TURN_CHECK_MS + 400);
    await room.talk("in my browser", 600);
    await room.quiet(TURN_CHECK_MS + 400);
    await room.hush();
  }, { endSilenceMs: 3000, quickEndMs: 1400, finishedTurn: async () => false });
  assert.equal(did.filter((line) => line.startsWith("turn asked")).length - 1, 2, `the wake phrase, then once for each pause: ${did.join(", ")}`);
});
