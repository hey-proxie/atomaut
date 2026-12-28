/**
 * Fakes only: no network, no real key and no file read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseHostConfig } from "../host/host-config.ts";
import { type QuestionName, QUESTIONS } from "./triage-provider.ts";
const KEY_PATH = "/fake/typesafe/key";
const HOST = JSON.stringify({
  schema: 1, home: "/h", binDir: "/h/bin", primary: "a", projects: [{ id: "a", checkout: "/h/a" }],
  gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] },
});
const withTriage = (triage?: unknown) => parseHostConfig(triage === undefined ? HOST : JSON.stringify({ ...JSON.parse(HOST), triage }));
const JEV = { provider: "jev", keyPath: KEY_PATH, minConfidence: 0.9 };

const NAMES = Object.keys(QUESTIONS) as QuestionName[];

test("haiku, an unknown provider and a minConfidence of 1.5 are REFUSED, each naming the key", () => {
  assert.throws(() => withTriage({ provider: "haiku" }), /`triage\.provider` `haiku` is not built; the Haiku triage is row B's/);
  assert.throws(() => withTriage({ provider: "gpt" }), /`triage\.provider` it must be one of jev, none/);
  assert.throws(() => withTriage({ ...JEV, minConfidence: 1.5 }), /`triage\.minConfidence`/);
  assert.throws(() => withTriage({ ...JEV, minConfidence: -0.1 }), /`triage\.minConfidence`/);
  assert.throws(() => withTriage({ ...JEV, minConfidence: "0.9" }), /`triage\.minConfidence`/);
  assert.throws(() => withTriage({ ...JEV, keyPath: "key" }), /`triage\.keyPath` it must be an absolute path/);
  assert.throws(() => withTriage({ provider: "jev" }), /`triage\.keyPath`/);
  assert.throws(() => withTriage("jev"), /`triage` it must be an object/);
  assert.deepEqual(withTriage(JEV).triage, JEV, "CONTROL: the same declaration without the fault is accepted");
  assert.deepEqual(withTriage({ provider: "jev", keyPath: KEY_PATH }).triage, JEV, "minConfidence defaults to the bar #4187 declared, 0.9");
  assert.ok(Object.isFrozen(withTriage(JEV).triage));
});

test("the fallback of every question wakes, so no question left unanswered can hold an order", () => {
  const fallbacks = Object.fromEntries(NAMES.map((name) => [name, QUESTIONS[name].fallback]));
  assert.deepEqual(fallbacks, { "asks-this-seat": "yes", repeat: "no", "names-red-main": "yes", "names-chairman-direction": "yes", "informational-only": "no" });
});
