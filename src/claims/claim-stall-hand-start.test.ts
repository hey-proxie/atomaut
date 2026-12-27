/**
 * #4789: A HAND-STARTED ENGINEER IS NOT RELEASED FOR THE PREVIOUS HOLDER'S MERGED PULL REQUEST.
 *
 * A hand start adds the `session:` label and writes no claim record, so the newest record on the row is the PREVIOUS holder's, and a pull request merged
 * for that holder read as the new one's landed work. a11ign#4524: `worker-4524` started 08:28Z and was released 08:32:05Z for agent-org#562, merged at
 * 22:01Z the evening before, against a record of 21:29:49Z.
 *
 * THE FIXTURE IS THAT SHAPE (times shifted): the previous holder's record at T0, the pull request merged at T0+30m, the hand start (label only) at T0+10h.
 * THE CONTROLS: the same row with the pull request merged AFTER the label is released as before, a row-claim claim (record and label together) is released
 * as before, and the same fixture with NO `labelEvents` seam is the unfixed reading and releases the first.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readLabelEvents, sessionLabelAddedAt } from "../claim-stall/stall-causes-and-claim-readings.ts";
import type { LabelEvent } from "./claim-provenance.types.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

afterEach(() => forgetActivation());

const ROW = 4524;
const SESSION = "worker-4524";
const MIN = 60_000;
const T0 = Date.parse("2026-10-09T21:29:49Z");
const at = (minutes: number) => new Date(T0 + minutes * MIN).toISOString();
/** The hand start, ten hours after the previous holder's record, in minutes. */
const START = 10 * 60;
const labelled = (minutes: number, session = SESSION): LabelEvent => ({ event: "labeled", label: `session:${session}`, at: at(minutes) });
test("sessionLabelAddedAt: the newest `labeled` event of that session's label; null for a refusal or none, never zero", () => {
  assert.equal(sessionLabelAddedAt([labelled(0), labelled(START)], SESSION), T0 + START * MIN, "a label put back dates the holder who has it now");
  assert.equal(sessionLabelAddedAt([{ event: "unlabeled", label: `session:${SESSION}`, at: at(5) }], SESSION), null, "an unlabeled event is not an addition");
  assert.equal(sessionLabelAddedAt([labelled(0, "worker-9")], SESSION), null);
  assert.equal(sessionLabelAddedAt(null, SESSION), null);
});

test("readLabelEvents: the code host's events are the history, and a refused or malformed read is null (never an empty history)", () => {
  const host = createFakeCodeHost();
  const { gate } = host.rowsWorld;
  gate.events.set(ROW, [labelled(0), labelled(START)].map((event) => ({ ...event, actor: null })));
  substituteCodeHost(host);
  assert.deepEqual(readLabelEvents(ROW, "a11ign/a11ign"), [labelled(0), labelled(START)]);
  assert.deepEqual(readLabelEvents(ROW + 1, "a11ign/a11ign"), [], "a row the read WORKED for and that has no event: empty, the twin of the nulls below");
  gate.events.set(ROW, new Error("HTTP 502"));
  assert.equal(readLabelEvents(ROW, "a11ign/a11ign"), null, "a history that was refused");
  host.rowsWorld.failures.set("labelEventsOf", new Error("gh: spawnSync gh ETIMEDOUT"));
  assert.equal(readLabelEvents(ROW + 1, "a11ign/a11ign"), null, "a call that was cut at its bound");
});
