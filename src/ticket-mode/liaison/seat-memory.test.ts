import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, test } from "@rstest/core";

import { continueFlags, conversationsOf, keepStyleNote, STYLE_NOTE_FILE, styleSkillOf } from "./seat-memory.ts";

const made: string[] = [];
const fresh = () => {
  const directory = mkdtempSync(join(tmpdir(), "seat-memory-"));
  made.push(directory);
  return directory;
};
afterAll(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }) });

test("a seat whose folder has a conversation is started with --continue, and a first start without one is not", () => {
  const config = fresh();
  const folder = "/Users/x/.local/state/atomaut/liaison";
  const environment = { CLAUDE_CONFIG_DIR: config };
  assert.equal(conversationsOf(folder, environment), join(config, "projects", "-Users-x--local-state-atomaut-liaison"));
  assert.deepEqual(continueFlags(folder, environment), []);
  mkdirSync(conversationsOf(folder, environment), { recursive: true });
  writeFileSync(join(conversationsOf(folder, environment), "notes.txt"), "");
  assert.deepEqual(continueFlags(folder, environment), [], "only a conversation file counts");
  writeFileSync(join(conversationsOf(folder, environment), "a1b2.jsonl"), "{}\n");
  assert.deepEqual(continueFlags(folder, environment), ["--continue"]);
});

test("tickets.liaison.styleSkill writes a style note into the seat's folder that names the skill for spoken and chat replies, and removing it removes the note", () => {
  const folder = fresh();
  const host = { tickets: { liaison: { styleSkill: "human-writing" } } };
  keepStyleNote(folder, host);
  const note = readFileSync(join(folder, STYLE_NOTE_FILE), "utf8");
  assert.match(note, /in the style of the `human-writing` skill\. Load it with the Skill tool before your first reply\./);
  assert.match(note, /chat and spoken replies included, even where its description says it is for documents only/);
  assert.match(note, /Speak as yourself, not as the person/);
  keepStyleNote(folder, { tickets: { liaison: {} } });
  assert.equal(existsSync(join(folder, STYLE_NOTE_FILE)), false);
});

test("a style skill is taken only as a skill name", () => {
  assert.equal(styleSkillOf({ tickets: { liaison: { styleSkill: "plugin:voice-style" } } }), "plugin:voice-style");
  assert.equal(styleSkillOf({ tickets: { liaison: { styleSkill: "x`; rm -rf ~" } } }), null);
  assert.equal(styleSkillOf({ tickets: { liaison: { styleSkill: 3 } } }), null);
  assert.equal(styleSkillOf(null), null);
});
