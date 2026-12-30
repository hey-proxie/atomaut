/**
 * HEY-609: `needs_attention` counts the gathered findings apart and lists them last
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { fakeBoard } from "./board/fake-board.test.support.ts";
import { readTools } from "./read-tools.ts";

const GATHERED = { id: "found:A11-1:aa", title: "page 18141", why: "gathered", rule: "saved page", escalation: null, since: null, state: "held", members: [{ id: "found:A11-1:aa", runKey: "A11-1", title: "page 18141" }] };

/** What `needs_attention` answers on an idle board that holds `groups`. */
async function answered(groups: readonly unknown[]): Promise<string> {
  const board = fakeBoard({ "GET /api/queue": { entries: [], paused: false, max: 3 }, "GET /api/session-asks": { at: 0, asks: [] }, "GET /api/board-signals": { at: 0, signals: [] },
    "GET /api/filings?state=held": { at: 0, state: "held", groups } });
  const tool = present(readTools({ board, now: () => 0 }).find(({ name }) => name === "needs_attention"), "needs_attention");
  const { text } = await tool.call({});
  return text;
}

test("HEY-609: needs_attention counts the gathered findings and lists them under a last heading", async () => {
  const text = await answered([GATHERED]);
  assert.match(text.split("\n", 1)[0], / · health: 0 · gathered: 1/);
  assert.match(text, /\nGathered for a rule \(1\):\n- /);
});

test("HEY-609: a host with nothing gathered reads as before", async () => {
  assert.doesNotMatch(await answered([]), /gathered/i);
});
