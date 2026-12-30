import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { START } from "../core-fixture.ts";
import { composeText } from "./compose.ts";

function assertCutKeepsLink(cut: string, kind: string, link: string) {
  assert.ok(cut.length <= 200, `${kind}: ${cut.length} characters`);
  assert.equal(cut.split("\n").at(-1), link, `${kind}: the link is the last line, whole`);
  assert.ok(cut.includes("…"), `${kind}: the text is what gave way`);
}

describe("the planner and the composers", () => {
  const event = { key: "k", kind: "request", severity: "info", firstSeenAt: START, text: "t", links: [], resolved: false, state: "", actions: [] };

  test("an over-long text is cut to maxText but the links are kept whole", () => {
    const withLink = { ...event, text: "w".repeat(500), links: ["https://example.test/keep-me"] };
    const text = composeText(withLink, { action: "send", kind: "first" }, { maxText: 100, reminderMax: 3 });
    assert.equal(text.length, 100);
    assert.ok(text.endsWith("\nhttps://example.test/keep-me"));
    assert.ok(text.includes("…"));
  });

  test("a brief cut to maxText keeps its opening line and its link whole and LAST, for every kind of send (a11ign/a11ign#3412 (5))", () => {
    const link = "https://github.com/a11ign/a11ign/issues/3229";
    const lines = ["What is happening: worker 4 is off", ...["Ask", "Only you because", "Checked", "How long", "Unblocks"].map((label) => `${label}: ${"w".repeat(80)}`)];
    const brief = { ...event, text: lines.join("\n"), links: [link] };
    const whole = composeText(brief, { action: "send", kind: "first" }, { maxText: 10_000, reminderMax: 3 });
    assert.equal(whole, `${lines.join("\n")}\n${link}`, "POSITIVE CONTROL: with room, the text is the brief then the link, unchanged");
    const plans: Parameters<typeof composeText>[1][] = [{ action: "send", kind: "first" }, { action: "send", kind: "update" }, { action: "send", kind: "reminder", reminder: 2 }];
    for (const plan of plans) {
      assertCutKeepsLink(composeText(brief, (plan), { maxText: 200, reminderMax: 3 }), plan.kind, link);
    }
    assert.ok(composeText(brief, { action: "send", kind: "first" }, { maxText: 200, reminderMax: 3 }).startsWith("What is happening: worker 4 is off\n"));
  });
});
