import { test } from "node:test";
import assert from "node:assert/strict";
import { promptNote } from "./run-reason.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

const declined = (command: string, agent?: string) =>
  ({ phase: "running", declined: { command, warning: "", at: 0, count: 1, told: true, ...(agent === undefined ? {} : { agent }) } }) as unknown as ViewEntry;

test("HEY-471: a decline whose command was off the pane says so on the card, not a sentence ending in a colon", () => {
  assert.equal(promptNote(declined("")), "A safety prompt was declined automatically: its command was too long to show");
  assert.equal(promptNote(declined("", "general-purpose")), "A safety prompt from the general-purpose subagent was declined automatically: its command was too long to show");
});

test("HEY-471: a decline with a known command reads as before", () => {
  assert.equal(promptNote(declined("rm x")), "A safety prompt was declined automatically: rm x");
});
