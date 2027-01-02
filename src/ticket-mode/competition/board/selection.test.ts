import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { ineligibility, isFirstWorkRound, isSelected } from "./selection.ts";

const LINE = "**Strategy:** competitive -- risky";

test("HEY-641: a plan's strategy line selects, and prose that names it does not", () => {
  assert.equal(isSelected({ plan: `# P\n\n${LINE}\n`, finals: [] }), true);
  for (const plan of [null, "Add the `**Strategy:** competitive` line.", "**Strategy:** competitively priced", "**Strategy:** ordinary"]) {
    assert.equal(isSelected({ plan, finals: [] }), false, String(plan));
  }
});

test("HEY-641: two failed runs in a row select, and no other ending counts", () => {
  const cases: [string[], boolean][] = [[["crashed", "no-outcome"], true], [["ready-pr", "crashed", "crashed"], true], [["crashed"], false], [["crashed", "ready-pr"], false], [["needs-human", "crashed"], false]];
  for (const [finals, isChosen] of cases) assert.equal(isSelected({ plan: null, finals }), isChosen, finals.join(" "));
});

const FRESH = { ticket: { key: "NBF-1" }, plannedRepo: "app", paths: ["app:src/"] } as unknown as Entry;
const entry = (more: Record<string, unknown>): Entry => ({ ...FRESH, ...more }) as Entry;

test("HEY-641: only the first round of a work run competes", () => {
  assert.equal(isFirstWorkRound(FRESH), true);
  for (const more of [{ plan: {} }, { review: {} }, { talk: true }, { session: "s" }, { cycleRound: {} }]) assert.equal(isFirstWorkRound(entry(more)), false, Object.keys(more).join(" "));
});

test("HEY-641: a run that names two repositories, has an open pull request or builds on an unmerged branch does not compete", () => {
  assert.equal(ineligibility(FRESH, [FRESH]), null);
  assert.equal(ineligibility(entry({ paths: ["app:src/", "lib:src/"] }), []), "its plan does not name one repository");
  assert.equal(ineligibility(entry({ outcome: { kind: "ready-pr", prs: [{ url: "https://github.com/o/app/pull/1" }] } }), []), "it has an open pull request");
  for (const more of [{ stackBase: {} }, { overlapStack: {} }, { stepBase: {} }]) assert.equal(ineligibility(entry(more), []), "it builds on an unmerged branch", Object.keys(more).join(" "));
  const blocked = entry({ blockers: [{ key: "NBF-9", state: "started", status: "In Progress", branch: "nbf-9", head: "abc123", pullRequests: [] }] });
  assert.equal(ineligibility(blocked, [blocked]), "it builds on an unmerged branch", "a run that will start on its blocker's branch");
});
