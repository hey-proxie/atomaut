import assert from "node:assert/strict";
import { test } from "node:test";

import { speaking, spokenForm, writtenFormProblems } from "./spoken.ts";
import type { TextMessage } from "./spoken.types.ts";

test("a URL is removed, with the hole it leaves, and the sentence around it stays", () => {
  assert.equal(spokenForm("Row 12 is ready. See https://example.com/a?b=1."), "Row 12 is ready. See.");
  assert.equal(spokenForm("Merged (https://example.com/pull/1) and closed"), "Merged and closed");
  assert.equal(spokenForm("One\nhttp://example.com\n\n\nTwo"), "One\n\nTwo");
  assert.equal(spokenForm("https://example.com"), "");
  assert.equal(spokenForm("Docs [https://a.example] and <https://b.example> here"), "Docs and here");
});

test("the trailing stamp is removed, also when a link follows it, and a time inside a sentence is not", () => {
  assert.equal(spokenForm("Two rows are ready.\n\nas of 14:05Z"), "Two rows are ready.");
  assert.equal(spokenForm("Ready.\nas of 14:05Z\nhttps://example.com\n"), "Ready.");
  assert.equal(spokenForm("It was green as of 14:05Z, he said."), "It was green as of 14:05Z, he said.");
});

test("each URL and stamp still in a text is named, and a speakable text has none", () => {
  assert.deepEqual(writtenFormProblems("see https://a.example and http://b.example/x.\n\nas of 09:00Z"), ["the URL https://a.example", "the URL http://b.example/x", 'the time stamp "as of 09:00Z"']);
  assert.deepEqual(writtenFormProblems("see the board"), []);
  for (const written of ["see https://a.example", "x\n\nas of 09:00Z", "(<http://a.example>) as of 09:00Z"]) assert.deepEqual(writtenFormProblems(spokenForm(written)), [], written);
});

test("speaking() changes the text for a spoken provider only", () => {
  const given: string[] = [];
  const send = (message: TextMessage) => { given.push(message.text); };
  speaking({ spoken: true }, send)({ text: "a https://a.example" });
  speaking({}, send)({ text: "a https://a.example" });
  assert.deepEqual(given, ["a", "a https://a.example"]);
});

test("words that are no URL and no stamp are left as they were, spaces and brackets and all", () => {
  for (const said of ["edit the .env file", "the .github folder !important", "call main() then wait : now", "see [ ] and < >"]) assert.equal(spokenForm(said), said);
});
