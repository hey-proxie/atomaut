/**
 * HEY-160: held filings are one `needs_attention` item for each group, in the lane their hold puts them in
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { groupHeld } from "../../ticket-mode/board-filing/held/held.ts";
import type { HeldEntry } from "../../ticket-mode/board-filing/held/held.types.ts";
import { REAL_HELD } from "../../ticket-mode/board-filing/held/held-titles.test.support.ts";
import type { FilingGroupView, FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import type { AttentionItem } from "../needs-attention.types.ts";
import { withGroupedFilings } from "./filing-items.ts";
import { laneOf } from "./lanes.ts";

const viewOf = (entries: readonly HeldEntry[]): FilingsView => ({ at: 0, state: "held", groups: groupHeld(entries).map((group): FilingGroupView => ({ ...group, state: "held" })) });
const raw = (target: string): AttentionItem => ({ kind: "filing-held", key: null, target, reason: "held by the daily cap", since: null, act: "no board action" });
const other: AttentionItem = { kind: "stalled", key: null, reason: "no event", since: null, act: "comment" };

test("HEY-160: the 51 raw held signals become 48 items, one for each group, in place of the signals", () => {
  const view = viewOf(REAL_HELD);
  const items = withGroupedFilings([other, ...REAL_HELD.map(({ id }) => raw(id))], view);
  assert.equal(items.filter(({ kind }) => kind === "filing-held").length, 48);
  assert.equal(items.filter(({ kind }) => kind === "stalled").length, 1, "an item of another kind stays");
  assert.equal(items.filter(({ lane }) => lane === "needs-you").length, 7, "the seven findings in an escalation item's area are the person's");
  assert.equal(items.filter(({ lane }) => lane === "findings-waiting").length, 41);
});

test("HEY-160: the four pnpm 12 findings are one item that names the runs of the other three, with the tools that act on it by its id", () => {
  const group = viewOf(REAL_HELD).groups.find(({ members }) => members.length > 1);
  assert.ok(group);
  const [item] = withGroupedFilings([], { at: 0, state: "held", groups: [group] });
  const others = group.members.slice(1).map(({ runKey }) => runKey).join(", ");
  assert.deepEqual(item, { kind: "filing-held", key: null, target: group.id, since: null, lane: "findings-waiting",
    reason: `held by the daily cap: would file "${group.title}"; 3 more like it from ${others}`,
    act: `filing_release(id: "${group.id}", confirm: true) files it now; filing_dismiss(id: "${group.id}", reason: "…", confirm: true) drops it` });
});

test("HEY-160: a finding held for an escalation item is in needs you, and says which area a person decides", () => {
  const [item] = withGroupedFilings([], viewOf(REAL_HELD.filter(({ escalation }) => escalation === "frozen")));
  assert.equal(item.lane, "needs-you");
  assert.match(item.reason, /^a person decides: frozen area: would file "ai-server has no jq/);
});

test("HEY-160: a filing sent to the board of a moved repository is waiting, and can only be dismissed", () => {
  const entry: HeldEntry = { id: "found:HEY-138:aa", title: "a defect in a moved repository", runKey: "HEY-138", why: "moved", escalation: null, since: 5 };
  const [item] = withGroupedFilings([], viewOf([entry]));
  assert.deepEqual({ lane: item.lane, since: item.since }, { lane: "findings-waiting", since: 5 });
  assert.match(item.act, /^filing_dismiss\(id: "found:HEY-138:aa", reason: "…", confirm: true\) drops it$/);
});

test("HEY-160: the raw signals stay when the held filings could not be read, and a group that is not held is not an item", () => {
  const items = [raw("found:HEY-1:aa"), other];
  assert.deepEqual(withGroupedFilings(items, null), items);
  const released: FilingGroupView = { ...viewOf(REAL_HELD.slice(0, 1)).groups[0], state: "released", at: 1 };
  assert.deepEqual(withGroupedFilings(items, { at: 0, state: "all", groups: [released] }), [other]);
});

test("HEY-609: a gathered finding is in the gathered lane, and its act names the merge, the release and the dismissal by its id", () => {
  const entry: HeldEntry = { id: "found:A11-1:aa", title: "page 18141", runKey: "A11-1", why: "gathered", escalation: null, since: 5, rule: "saved page" };
  const [item] = withGroupedFilings([], viewOf([entry]));
  assert.equal(item.lane, "gathered");
  assert.match(item.reason, /^gathered for a rule, not filed one by one: would file "page 18141"$/);
  assert.match(item.act, /^filing_merge\(ids: \["found:A11-1:aa", …\], into: .*filing_release\(id: "found:A11-1:aa".*filing_dismiss\(id: "found:A11-1:aa"/);
});

test("HEY-656: a shared reason is in needs you, with the tools that release or dismiss it", () => {
  const entry: HeldEntry = { id: "same-reason:P-1:timing", title: "3 places give timing as the reason", runKey: null, why: "same-reason", escalation: null, since: 5, tickets: ["T-1"] };
  const [item] = withGroupedFilings([], viewOf([entry]));
  assert.equal(item.lane, "needs-you");
  assert.match(item.reason, /^a person decides: several places give the same reason: would file/);
  assert.match(item.act, /^filing_release\(id: "same-reason:P-1:timing", confirm: true\) files it now; filing_dismiss/);
  assert.equal(laneOf({ kind: "filing-held", reason: item.reason }), "needs-you", "from a board that serves only the signals");
});
