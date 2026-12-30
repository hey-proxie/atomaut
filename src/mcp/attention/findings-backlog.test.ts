/**
 * HEY-265: held findings that pile up are one item for the managing agent, which clears by itself
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import type { FilingGroupView, FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import { attentionItems } from "../needs-attention.ts";
import { BACKLOG_AGE_MS, BACKLOG_GROUPS, findingsBacklogItems } from "./findings-backlog.ts";

const NOW = Date.UTC(2026, 11, 22, 9);
const HOUR = 60 * 60 * 1000;
const groupOf = (index: number, over: Partial<FilingGroupView> = {}): FilingGroupView =>
  ({ id: `found:HEY-${index}:aa`, title: `defect ${index}`, why: "cap", escalation: null, since: NOW - HOUR, state: "held", members: [{ id: `found:HEY-${index}:aa`, runKey: `HEY-${index}`, title: `defect ${index}` }], ...over });
const viewOf = (count: number, over: Partial<FilingGroupView> = {}): FilingsView => ({ at: NOW, state: "held", groups: Array.from({ length: count }, (_, index) => groupOf(index, over)) });

test("HEY-265: the item is raised at 16 held groups, and not at 15", () => {
  assert.equal(findingsBacklogItems(viewOf(BACKLOG_GROUPS + 1), NOW).length, 1);
  assert.deepEqual(findingsBacklogItems(viewOf(BACKLOG_GROUPS), NOW), []);
});

test("HEY-265: the item is raised when the oldest has waited more than 24 h, and not at exactly 24 h", () => {
  assert.equal(findingsBacklogItems(viewOf(1, { since: NOW - BACKLOG_AGE_MS - 1 }), NOW).length, 1);
  assert.deepEqual(findingsBacklogItems(viewOf(1, { since: NOW - BACKLOG_AGE_MS }), NOW), []);
});

test("HEY-265: it names the count, the oldest and the tools, and is in the managing agent's lane and never in needs you", () => {
  const filings = { ...viewOf(2), groups: [groupOf(1), groupOf(2, { since: NOW - 50 * HOUR })] };
  const items = attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, filings }, NOW).filter(({ kind }) => kind === "findings-backlog");
  assert.deepEqual(items.map(({ lane, since }) => ({ lane, since })), [{ lane: "watching", since: NOW - 50 * HOUR }]);
  assert.equal(items[0].reason, "2 filing groups are held; the oldest, \"defect 2\" (found:HEY-2:aa), has waited 2 d 2 h");
  assert.match(items[0].act, /^filings lists them.*filing_release\(ids: .*filing_dismiss\(ids: /);
});

test("HEY-265: it is gone once the backlog has drained, when the filings cannot be read, and for findings a person decides", () => {
  assert.deepEqual(findingsBacklogItems(viewOf(0), NOW), []);
  assert.deepEqual(findingsBacklogItems(null, NOW), []);
  assert.deepEqual(findingsBacklogItems(viewOf(20, { why: "escalation", escalation: "access", since: NOW - 90 * HOUR }), NOW), []);
});

testEach("HEY-523: a finding seen once never drains, so it is no part of the backlog", [{ name: "one page", why: "one-page" as const }, { name: "one reading", why: "one-reading" as const }, { name: "gathered for a rule", why: "gathered" as const }], ({ why }) => {
  assert.deepEqual(findingsBacklogItems(viewOf(20, { why, since: NOW - 90 * HOUR }), NOW), []);
});
