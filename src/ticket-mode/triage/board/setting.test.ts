/**
 * HEY-675: `tickets.triage` is off when absent, each key has a default, and a wrong key or value is refused by name.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { attempt } from "../../../lib/attempt.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { TicketSettingsRefusalError } from "../../settings/settings-refusal.ts";

const clones = { app: "/work/app" };
const triage = (tickets: Record<string, unknown>) => parseTicketSettings({ clones, tickets }, { home: "/home/me" }).triage;
const DEFAULTS = { enabled: false, goal: "", afterHours: 12, heldNotes: 20, whenIdle: true, minHoursBetween: 4, maxUsd: 12 };

test("an absent block is no setting, and an empty one is off with no goal and every default", () => {
  assert.equal(triage({}), undefined);
  assert.deepEqual(triage({ triage: {} }), DEFAULTS);
});

test("each key given is kept, the goal without the spaces around it, and act false is taken", () => {
  const given = { enabled: true, goal: " Ship what users see first. ", afterHours: 0.5, heldNotes: 3, whenIdle: false, minHoursBetween: 0, maxUsd: 2.5 };
  assert.deepEqual(triage({ triage: { ...given, act: false, _note: "a comment" } }), { ...given, goal: "Ship what users see first." });
});

/** What the board says of `block`, or "accepted". */
function refused(block: unknown): string {
  const read = attempt(() => triage({ triage: block }));
  if (read.ok) return "accepted";
  assert.ok(read.error instanceof TicketSettingsRefusalError);
  return read.error.message;
}

test("a wrong value, an unknown key, a goal too long and act true are each refused by name", () => {
  const cases: readonly (readonly [unknown, RegExp])[] = [
    [[], /tickets\.triage\b.*must be an object/], [{ every: 1 }, /tickets\.triage\.every\b/], [{ enabled: "yes" }, /tickets\.triage\.enabled/], [{ act: true }, /tickets\.triage\.act.*only records/],
    [{ goal: 7 }, /tickets\.triage\.goal/], [{ goal: "x".repeat(2001) }, /tickets\.triage\.goal.*2000/], [{ afterHours: 0 }, /tickets\.triage\.afterHours/], [{ heldNotes: 1.5 }, /tickets\.triage\.heldNotes/],
    [{ heldNotes: 0 }, /tickets\.triage\.heldNotes/], [{ whenIdle: 1 }, /tickets\.triage\.whenIdle/], [{ minHoursBetween: -1 }, /tickets\.triage\.minHoursBetween/], [{ maxUsd: 0 }, /tickets\.triage\.maxUsd/],
  ];
  for (const [block, words] of cases) assert.match(refused(block), words, JSON.stringify(block));
  assert.equal(refused({ goal: "x".repeat(2000) }), "accepted", "2000 characters are a goal");
});
