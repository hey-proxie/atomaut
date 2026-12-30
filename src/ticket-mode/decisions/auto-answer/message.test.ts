import assert from "node:assert/strict";
import { test } from "node:test";

import { messageOf } from "./message.ts";

test("A11-438: the run's message says the answer is automatic, quotes the question and the answer, lists the sources, and says where the ticket records it and that it is not a person's decision", () => {
  const message = messageOf("Which repository?", { answer: "agent-org", confidence: 0.95, sources: [{ label: "the parent ticket A11-1", url: "https://linear.app/x/A11-1" }, { label: "agent-org's AGENTS.md" }] }, { heading: "## Decisions (automatic answer, 2026-10-25)", url: "https://linear.app/x/A11-2" });
  assert.ok(message.includes("`## Decisions (automatic answer, 2026-10-25)`, at https://linear.app/x/A11-2"));
  assert.match(message, /any entry of a person outranks it, whichever is newer/);
  assert.match(message, /answered your question automatically.*95% sure/);
  assert.ok(message.includes("> Which repository?") && message.includes("> agent-org"));
  assert.ok(message.includes("- the parent ticket A11-1 (https://linear.app/x/A11-1)\n- agent-org's AGENTS.md"));
  assert.match(message, /It is not a person's decision: list it under "Decisions made without a person"/);
});
