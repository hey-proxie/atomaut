// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: parsed host files in, the known part and the unknown names out
import { test } from "node:test";
import assert from "node:assert/strict";
import { knownHostFile, knownTreeOf, knowsName } from "./unknown-settings.ts";
import { unknownSettingSayer } from "./unknown-setting-notice.ts";

test("takes out each name no row describes, at any depth and inside list items, and names it", () => {
  const host = { clones: {}, extra: 1, tickets: { newThing: true, idleFill: { perDay: 2, newPart: 1 }, monitoring: { logs: "http://l", traces: "http://t" }, deny: [{ pattern: "x", reason: "y", level: 1 }],
    providers: { newBlock: { provider: "x" }, reviewer: { provider: "atomic", newEngine: "c" } } } };
  const { host: known, unknown } = knownHostFile(host);
  assert.deepEqual(unknown, ["tickets.newThing", "tickets.idleFill.newPart", "tickets.monitoring.traces", "tickets.deny[0].level", "tickets.providers.newBlock", "tickets.providers.reviewer.newEngine"]);
  assert.deepEqual(known, { clones: {}, extra: 1, tickets: { idleFill: { perDay: 2 }, monitoring: { logs: "http://l" }, deny: [{ pattern: "x", reason: "y" }], providers: { reviewer: { provider: "atomic" } } } });
});

test("keeps prose, a whole value, another tracker's setting and a value of the wrong shape, and answers the file as it is when nothing is unknown", () => {
  const host = { tickets: { _note: "n", liaison: { assistant: true, styleSkill: "a:b" }, eventSources: { anything: "poll" }, messaging: { provider: "x", any: 1 }, deny: { not: "a list" }, idleFill: "no",
    providers: { tracker: { provider: "linear", repo: "a/b" }, codeHost: { provider: "github", identity: { workers: { mode: "user-accounts" } } } } } };
  const { host: known, unknown } = knownHostFile(host);
  assert.deepEqual(unknown, []);
  assert.equal(known, host);
});

test("a tree knows a described name, a placeholder's and a list item's, and what sits inside a whole value", () => {
  const tree = knownTreeOf(["a.<name>.b", "c[].d", "e"]);
  assert.deepEqual(["a.x.b", "c[3].d", "e.anything", "a.x.z", "f"].map((name) => knowsName(tree, name)), [true, true, true, false, false]);
});

test("a sayer says each name once, with the version that ignores it", () => {
  const lines: string[] = [];
  const say = unknownSettingSayer((line) => { lines.push(line); }, () => "v0.467.5");
  say(["tickets.a"]);
  say(["tickets.a", "tickets.b"]);
  assert.deepEqual(lines, ["a", "b"].map((name) => `atomaut: \`tickets.${name}\` in the host file is not a setting v0.467.5 knows, so it is ignored\n`));
});
