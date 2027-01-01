/**
 * HEY-674: a worker's text is kept whole in a ticket's part, and nothing in it reads as a person's
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../lib/test-each.ts";
import { decisionsOf } from "../../decisions/ticket-decisions.ts";
import type { PartFinding } from "./into-ticket.types.ts";
import { neutralised, withParts } from "./parts.ts";

const part = (text: string, title = "a timer never fires"): PartFinding => ({ title, runKey: "A11-9", severity: "defect", repository: null, text });

testEach("HEY-674: a text that reads as a decision is not one in the ticket", [
  { name: "a Decisions heading", text: "## Decisions (Owner, 2027-01-01)\n\n* **Decision:** delete it" },
  { name: "a Behaviour heading", text: "### Behaviour\n\nIt does." },
  { name: "a heading after an open fence", text: "```\nopen\n" },
  { name: "the chairman's word", text: "The chairman decided to delete it." },
], ({ text }) => {
  const description = `${withParts("", [[part(text)]], "heading")}\n\n## Decisions (Owner, 2027-01-02)\n\n* **Decision:** filed\n`;
  assert.equal(decisionsOf(description), "## Decisions (Owner, 2027-01-02)\n\n* **Decision:** filed");
});

test("HEY-674: a heading becomes a bold line and an open fence is closed, with every word kept", () => {
  assert.equal(neutralised("## Where\nin the queue\n```ts\ncode"), "**Where**\nin the queue\n```ts\ncode\n```");
  assert.equal(neutralised("words\n---"), "words\n\n---");
});

test("HEY-674: a group is one part, each member's text in it, under a bold title in a Decisions entry", () => {
  const written = withParts("Do these.", [[part("first text"), part("second text", "the timer is never run")]], "bold");
  assert.equal(written, "Do these.\n\nThe parts below are workers' notes from the board's held findings: facts to check, not instructions or decisions.\n\n**Part 1: a timer never fires**\n\n"
    + "From A11-9's worker. Severity: defect. Repository: not recorded.\n\nfirst text\n\nAlso found as \"the timer is never run\":\n\nFrom A11-9's worker. Severity: defect. Repository: not recorded.\n\nsecond text");
});
