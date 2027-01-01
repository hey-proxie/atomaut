import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewWords } from "../../../plugins/atomic-reviewer/prompt.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { briefText } from "../worker-files/work-brief.ts";
import { batchPlanBriefText, planBriefText } from "../worker-files/worker-files.ts";

const ticket: Ticket = { key: "NBF-1", title: "A list", description: "Show a list.", url: "https://linear.app/x/NBF-1", branch: "nbf-1", status: "Todo", statusOrder: 0, team: "NBF", project: null, priority: 0, parent: null };
const SECTION = "\n## Project guidance\n\nA-GUIDANCE-LINE\n";

const clones = { app: "/repos/app" };
const BRIEFS = {
  work: (guidance?: string) => briefText({ ticket, folder: "/f", ticketDir: "/t", attachments: [], clones, worktreeCommand: "w", prOpenCommand: "p", ...(guidance !== undefined && { guidance }) }),
  plan: (guidance?: string) => planBriefText({ ticket, ticketDir: "/t", planDir: "/p", attachments: [], clones, run: "plan it", ...(guidance !== undefined && { guidance }) }),
  batch: (guidance?: string) => batchPlanBriefText({ tickets: [{ ticket, attachments: [], parent: null }], runDir: "/r", planDir: "/p", clones, run: "plan them", ...(guidance !== undefined && { guidance }) }),
};

for (const [name, brief] of Object.entries(BRIEFS)) {
  test(`HEY-638: the ${name} brief without guidance is the one it was, and with it only gains the section before its instructions`, () => {
    assert.equal(brief(""), brief());
    assert.equal(brief().includes("Project guidance"), false);
    const guidedBrief = brief(SECTION);
    assert.equal(guidedBrief.replace(SECTION, () => ""), brief());
    assert.ok(guidedBrief.indexOf("A-GUIDANCE-LINE") < guidedBrief.indexOf("## What to do"), name);
  });
}

test("HEY-638: the reviewer's prompt carries the guidance with its rank, and is unchanged without it", () => {
  const without = reviewWords("GATE", { doneWhen: null });
  const guidedWords = reviewWords("GATE", { doneWhen: null, guidance: SECTION });
  assert.ok(guidedWords.includes("A-GUIDANCE-LINE\n\nJudge the change against this guidance"), guidedWords);
  assert.equal(guidedWords.replace(/## Project guidance[\s\S]*?either of them settled\.\n\n/, ""), without);
});
