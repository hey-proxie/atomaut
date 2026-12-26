// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fetchReadyIssueNumbers } from "../../board/board-snapshot.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { board, onBoard, readyOffBoard } from "./board-snapshot-fixture.ts";

afterEach(() => forgetActivation());

test("fetchReadyIssueNumbers: asks for the OPEN rows labelled ready, the number only, and answers theirs -- not the closed ones, not the unlabelled (#5076)", () => {
  const { world, asked } = board();
  onBoard(world, 717, { ready: true });
  onBoard(world, 725, { ready: true });
  world.rows.set(700, fakeRow(world, 700, { state: "CLOSED", labels: ["ready"] }));
  world.rows.set(701, fakeRow(world, 701, { labels: ["backlog"] }));
  assert.deepEqual(fetchReadyIssueNumbers().toSorted((a, b) => a - b), [717, 725]);
  assert.equal(asked("readRowsByLabel").length, 1, "one read of the by-label connection");
  const { request } = asked("readRowsByLabel")[0];
  assert.deepEqual({ label: request.label, state: request.state, select: request.select, repo: request.repo }, { label: "ready", state: "OPEN", select: "number", repo: REPO },
    "the connection's own query is the plugin's (board-snapshot-rows.test.ts): never a `--label` search, and the one field read is the number");
});

test("fetchReadyIssueNumbers: exactly `limit` rows back is refused as indistinguishable from truncated, "
  + "same discipline as ready-label-audit.ts's fetchIssues", () => {
  const { world } = board();
  for (const number of [1, 2, 3]) readyOffBoard(world, number);
  assert.throws(() => fetchReadyIssueNumbers({ limit: 3 }), /exactly the requested limit/);
  assert.deepEqual(fetchReadyIssueNumbers({ limit: 4 }).toSorted((a, b) => a - b), [1, 2, 3], "control: one under the limit is a complete read");
});

/** A response that is a JSON object and not a connection of rows. */
const notAConnectionRun = () => JSON.stringify({ not: "a list" });

test("fetchReadyIssueNumbers: a response that is not a connection is refused rather than guessed at", () => {
  assert.throws(() => fetchReadyIssueNumbers({ run: notAConnectionRun }), /could not list open ready issues[\s\S]*did not come back as a connection/);
});

test("fetchReadyIssueNumbers: gh failing throws, never falls back to an empty (falsely clean) "
  + "population", () => {
  const { world } = board();
  readyOffBoard(world, 1);
  world.failures.set("readRowsByLabel", new Error("gh: not authenticated"));
  assert.throws(() => fetchReadyIssueNumbers(), /could not list open ready issues[\s\S]*not authenticated/);
});
