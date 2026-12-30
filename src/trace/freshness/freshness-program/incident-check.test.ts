import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../../plugins/active.ts";
import { episodeFileFor, NO_EPISODE } from "../episode-record.ts";
import { INCIDENT_ROW } from "../freshness-effects.ts";
import type { Effects } from "../freshness-effects.types.ts";
import { home, message, MINUTE, NOW, recorder, setMtime, turn, writeStore } from "../freshness-fixture.ts";
import { INCIDENT_CLASS, incidentComment, incidentOrder } from "../freshness-reading.ts";
import { advance, checkAndRaise, ingestThenCheck } from "./incident-check.ts";
import { OWED_AFTER_MS } from "./owed-turns.ts";
import { transcriptRoots } from "./transcript-roots.ts";

afterEach(() => forgetActivation());

test("the incident is raised ONCE over three consecutive stale checks, and again after a recovery", async () => {
  const fakeHome = home();
  const { sent, effects } = recorder();
  const check = (now: number) => { fakeHome.touch(11 * MINUTE, now); return checkAndRaise({ storePath: fakeHome.storePath, now, roots: transcriptRoots(fakeHome.dir), effects }); };
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]);
  const first = await check(NOW);
  assert.deepEqual(first.raised, ["comment", "order"]);
  for (const at of [NOW + 5 * MINUTE, NOW + 10 * MINUTE]) await check(at);
  assert.equal(sent.comment.length, 1, "one comment on the standing row across three stale checks");
  assert.equal(sent.order.length, 1, "one order to the owning seat across the same three");
  assert.match(sent.comment[0], new RegExp(`class \`${INCIDENT_CLASS}\``));
  assert.match(sent.order[0], new RegExp(String.raw`^Class: ${INCIDENT_CLASS}\n`), "the order's first line is the class prompt:session records it under");
  assert.ok(sent.order[0].includes(`#${INCIDENT_ROW}`));

  appendFileSync(fakeHome.storePath, `${turn("t2", NOW + 14 * MINUTE, "session")}\n`);
  const recovered = await check(NOW + 15 * MINUTE);
  assert.equal(recovered.episode.open, false);
  assert.deepEqual(recovered.raised, []);
  for (const at of [NOW + 30 * MINUTE, NOW + 35 * MINUTE]) await check(at);
  assert.equal(sent.comment.length, 2, "a second comment, for the second episode");
  assert.equal(sent.order.length, 2, "a second order, for the second episode");
});

test("a quiet check (nothing owed) neither opens an episode nor ends the open one", async () => {
  const fakeHome = home();
  const { sent, effects } = recorder();
  const check = (now: number) => checkAndRaise({ storePath: fakeHome.storePath, now, roots: transcriptRoots(fakeHome.dir), effects });
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]);
  fakeHome.touch(60 * MINUTE, NOW);
  const checked = await check(NOW);
  assert.deepEqual(checked.raised, [], "nothing owed, nothing raised");
  fakeHome.touch(11 * MINUTE, NOW + MINUTE);
  await check(NOW + MINUTE);
  fakeHome.touch(60 * MINUTE, NOW + 2 * MINUTE);
  await check(NOW + 2 * MINUTE);
  fakeHome.touch(11 * MINUTE, NOW + 3 * MINUTE);
  await check(NOW + 3 * MINUTE);
  assert.deepEqual([sent.comment.length, sent.order.length], [1, 1], "one episode across the quiet check");
});

test("a refused effect is tried again next run and the one that landed is not sent twice", async () => {
  const fakeHome = home();
  const { sent, effects, refuse } = recorder({ comment: true });
  const check = (now: number) => { fakeHome.touch(11 * MINUTE, now); return checkAndRaise({ storePath: fakeHome.storePath, now, roots: transcriptRoots(fakeHome.dir), effects }); };
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]);
  const first = await check(NOW);
  assert.deepEqual(first.raised, ["order"], "the order landed although the comment was refused");
  assert.ok(sent.log.some((line) => /comment on #928 was refused/.test(line)));
  refuse.comment = false;
  const second = await check(NOW + 5 * MINUTE);
  assert.deepEqual(second.raised, ["comment"]);
  await check(NOW + 10 * MINUTE);
  assert.deepEqual([sent.comment.length, sent.order.length], [1, 1]);
});

/** One run of the unit with a clock that the ingest moves: `INGEST_TOOK` passes between the clock's one reading and the check, as a real ingest's seconds do. The ingest is a stand-in: the hold-back itself is `store.ts`'s and is tested there. */
const INGEST_TOOK = 20 * 1000;
/**
 * One run of the unit over a message that is `messageAgeAtIngestStart` old when the ingest starts. The newest turn is old, so only the message can make this stale.
 * @param fakeHome the scratch home the run is made in
 * @param messageAgeAtIngestStart the age of the message when the ingest starts, in milliseconds
 */
async function runUnit(fakeHome: ReturnType<typeof home>, messageAgeAtIngestStart: number) {
  let clock = NOW;
  let reads = 0;
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]);
  writeFileSync(fakeHome.transcript, `${message("assistant", NOW - messageAgeAtIngestStart)}\n`);
  setMtime(fakeHome.transcript, NOW - messageAgeAtIngestStart);
  const { sent, effects } = recorder();
  const ran = await ingestThenCheck({
    storePath: fakeHome.storePath, roots: transcriptRoots(fakeHome.dir), effects,
    clock: () => { reads += 1; return clock; },
    ingest: () => { clock += INGEST_TOOK; return "ingested"; },
  });
  return { ...ran, sent, reads, checkedAt: clock };
}


test("a11ign/agent-org#1091: a message 9:59 old when the ingest STARTED is not owed; the ingest moved the clock past ten minutes, so a reading taken after it would have owed one, and this one does not", async () => {
  const fakeHome = home();
  const messageAt = NOW - 9 * MINUTE - 59 * 1000;
  const ran = await runUnit(fakeHome, 9 * MINUTE + 59 * 1000);
  assert.equal(ran.checkedAt - NOW, INGEST_TOOK, "POSITIVE CONTROL: the ingest moved the clock, so a clock read after it would see the message past the ten-minute mark");
  assert.ok(ran.checkedAt - messageAt >= OWED_AFTER_MS, "a reading after the ingest would have owed it (10:19 old)");
  assert.equal(ran.reads, 1, "the clock is read once, before the ingest");
  assert.equal(ran.ingested, "ingested", "the ingest's own result is handed back for the exit code");
  assert.equal(ran.reading.working, true, "past the hold-back at the ingest's start: a working session");
  assert.deepEqual(ran.reading.unmet, [], "but not owed a turn at the start, so there is nothing to be stale for");
  assert.equal(ran.reading.stale, false);
  assert.deepEqual(ran.raised, []);
  assert.deepEqual(ran.sent.comment, [], "no incident is posted for a message the ingest was not yet owed");
  const episodeFile = episodeFileFor(fakeHome.storePath);
  assert.ok(!existsSync(episodeFile) || JSON.parse(readFileSync(episodeFile, "utf8")).open === false, "no open episode was written for it");
});

test("a11ign/agent-org#1091 POSITIVE CONTROL: a message 10:02 old when the ingest started was owed a turn and has none, so the same run reads STALE", async () => {
  const fakeHome = home();
  const ran = await runUnit(fakeHome, 10 * MINUTE + 2 * 1000);
  assert.deepEqual(ran.reading.unmet, [{ transcript: "session", at: NOW - 10 * MINUTE - 2 * 1000 }]);
  assert.equal(ran.reading.stale, true, "the check is not made blind to make the held-back case pass");
  assert.deepEqual(ran.raised, ["comment", "order"]);
  assert.match(incidentComment(ran.reading, NOW), /STALE/);
});

test("the episode is written before the effects, so a run killed in them raises again and does not lose the incident", async () => {
  const fakeHome = home();
  writeStore(fakeHome.storePath, [turn("t1", NOW - 11 * MINUTE)]);
  fakeHome.touch(11 * MINUTE);
  const killed: Effects = { comment: () => { throw new Error("killed"); }, order: () => { throw new Error("killed"); }, log: () => {} };
  await checkAndRaise({ storePath: fakeHome.storePath, now: NOW, roots: transcriptRoots(fakeHome.dir), effects: killed });
  const held = JSON.parse(readFileSync(episodeFileFor(fakeHome.storePath), "utf8"));
  assert.deepEqual([held.open, held.commented, held.ordered], [true, false, false]);
});

test("advance is pure: a stale store opens once, a current store with a turn inside the window closes, and a quiet one changes nothing", () => {
  const owed = [{ transcript: "session", at: NOW - 11 * MINUTE }];
  const stale = { newestTurnAt: NOW - 11 * MINUTE, ageMs: 11 * MINUTE, working: true, unmet: owed, stale: true };
  const opened = advance(NO_EPISODE, stale, NOW);
  assert.deepEqual(opened, { open: true, since: NOW, commented: false, ordered: false });
  assert.equal(advance(opened, stale, NOW + MINUTE), opened, "an open episode is returned as it is");
  assert.equal(advance(opened, { ...stale, working: false, unmet: [], stale: false }, NOW + MINUTE), opened, "old and not owed changes nothing");
  assert.equal(advance(opened, { newestTurnAt: NOW, ageMs: MINUTE, working: true, unmet: [], stale: false }, NOW + MINUTE), NO_EPISODE);
  assert.deepEqual(advance(NO_EPISODE, { newestTurnAt: NOW, ageMs: MINUTE, working: true, unmet: owed, stale: true }, NOW), { open: true, since: NOW, commented: false, ordered: false }, "a stale store with a fresh turn is still stale");
  assert.equal(advance(NO_EPISODE, { newestTurnAt: NOW - 11 * MINUTE, ageMs: 11 * MINUTE, working: false, unmet: [], stale: false }, NOW), NO_EPISODE);
  assert.ok(incidentOrder(stale, NOW).startsWith(`Class: ${INCIDENT_CLASS}\n`));
});
