// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { threadCpuMs } from "../../src/lib/thread-cpu-fixture.ts";
import { createIntentMatcher, isFinishedSentence, wordsOf } from "./intent.ts";
import { DEFAULTS } from "./settings.ts";

const matcher = createIntentMatcher(DEFAULTS);
const kindOf = (transcript: string) => matcher.match(transcript).kind;

test("a wake phrase is the start of an utterance, whichever way Whisper spells Claude", () => {
  for (const heard of ["Hey Claude.", "hey, Cloud!", "Hey Clod", "hey claud", "Hey, Claude?"]) assert.equal(kindOf(heard), "wake", heard);
  for (const heard of ["I said hey Claude", "Claude", "hey there", "the cloud is down", ""]) assert.equal(kindOf(heard), null, heard);
});

test("what follows the wake phrase is returned as it was said, so no word of it is folded or lost", () => {
  assert.deepEqual(matcher.match("Hey Cloud, what are the cloud costs for HEY-70?"), { kind: "wake", rest: "what are the cloud costs for HEY-70?" });
  assert.deepEqual(matcher.match("Hey Claude."), { kind: "wake", rest: "" });
});

test("a stop is the whole utterance: a stop phrase said once or more, and nothing beside it", () => {
  for (const heard of ["Stop.", "stop, stop", "Stop, Claude!", "Cloud stop", "STOP CLAUDE stop"]) assert.equal(kindOf(heard), "stop", heard);
  for (const heard of ["don't stop the deploy", "stop the worker on HEY-70", "claude, please stop the build"]) assert.equal(kindOf(heard), null, heard);
});

test("a stop said with filler words around it is still a stop, and the ways people say stop are stops", () => {
  const stops = ["Okay, stop.", "Stop, stop, please.", "Claude, just stop now.", "No, stop!", "Stop talking.", "Hold on.", "Be quiet, Claude.", "Okay, enough.", "Wait, stop."];
  for (const heard of stops) assert.equal(kindOf(heard), "stop", heard);
  for (const heard of ["okay", "wait for the build", "hold on to that ticket", "quiet please in the logs", "just stop the deploy now"]) assert.equal(kindOf(heard), null, heard);
});

test("a transcript that repeats a stop phrase over and over is judged at once", () => {
  const cpuMs = threadCpuMs(() => {
    assert.equal(kindOf(`${"stop claude stop ".repeat(24)}the build`), null);
    assert.equal(kindOf("stop claude stop ".repeat(24)), "stop");
  });
  assert.ok(cpuMs < 500);
});

test("goodbye Claude and bye Claude put the listener to sleep", () => {
  for (const heard of ["Goodbye, Claude.", "Good bye Claude", "bye cloud"]) assert.equal(kindOf(heard), "sleep", heard);
  assert.equal(kindOf("goodbye everyone"), null);
});

test("stop listening, go to sleep and that's all put it to sleep, with the polite words said around them", () => {
  const asleep = ["Stop listening.", "Claude, stop listening.", "Okay, thanks, you can stop listening now.", "Go to sleep, Claude.", "That's all for now, thanks.", "Thank you, that's all.", "Bye!"];
  for (const heard of asleep) assert.equal(kindOf(heard), "sleep", heard);
  const messages = ["stop listening to that podcast", "don't go to sleep", "is that all for the auth ticket?", "thanks", "okay", "thank you Claude"];
  for (const heard of messages) assert.notEqual(kindOf(heard), "sleep", heard);
  assert.equal(kindOf("stop"), "stop", "stop on its own still only stops the speech");
});

test("the project's own phrases replace the default ones", () => {
  const own = createIntentMatcher({ wakePhrases: ["computer"], stopPhrases: ["enough"] });
  assert.deepEqual([own.match("Computer, status").kind, own.match("Enough!").kind, own.match("hey claude").kind, own.match("stop").kind], ["wake", "stop", null, null]);
});

test("words are lower case, without punctuation or apostrophes", () => {
  assert.deepEqual(wordsOf("Don't — STOP, the  (cloud)!"), ["dont", "stop", "the", "claude"]);
});

test("wakeWithin finds the wake phrase after other talk in the room, and returns what follows it", () => {
  const matcher = createIntentMatcher({ wakePhrases: ["hey claude"], stopPhrases: ["stop"] });
  assert.deepEqual(matcher.wakeWithin?.("- Hey! - Come on. - Hey Cloud, what is the board doing?"), { kind: "wake", rest: "what is the board doing?" });
  assert.deepEqual(matcher.wakeWithin?.("we talked about the deploy all morning"), { kind: null, rest: "" });
});

test("soundsFinished: a sentence with an end mark is finished, unless it ends on a word people trail off on or an ellipsis", () => {
  for (const finished of ["What is the board doing?", "Merge it.", "Great!", "Is it done yet?\")"]) assert.equal(isFinishedSentence(finished), true, finished);
  for (const open of ["Can you check the deploy and", "Can you check the deploy and.", "So um.", "I was thinking...", "Let me think…", ""]) assert.equal(isFinishedSentence(open), false, open);
});
