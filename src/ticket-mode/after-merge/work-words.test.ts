import assert from "node:assert/strict";
import { test } from "node:test";

import { workWordIn } from "./work-words.ts";

const WORDS = ["capture", "captures", "trial", "deploy", "switch", "switched", "switching", "make", "create", "provision", "set up", "turn on", "turn off", "enable", "disable"];

test("HEY-470: each word that suggests work is found, as written and ignoring case", () => {
  for (const word of WORDS) {
    assert.equal(workWordIn(`We ${word} it.`), word, word);
    assert.equal(workWordIn("plain line", `${word.toUpperCase()} first`), word.toUpperCase(), `${word} in a second text`);
  }
});

test("HEY-470: a line that only reads is not work: deployed, installed, and a word inside another word", () => {
  for (const line of ["After it is deployed, the page shows it.", "Once installed, the doctor shows one version.", "The captured log and the remake are quoted.", "The switches and trials are listed.", "A re-enable is logged.", "The settings page sets the field."]) assert.equal(workWordIn(line), null, line);
});
