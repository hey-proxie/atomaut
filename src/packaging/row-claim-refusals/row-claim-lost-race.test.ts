// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every read and write is the in-memory code host's, and the claim's `run` refuses to be called.
/**
 * A LOST RACE IS SEEN: another session's label lands between the claim's own write and its re-read, since GitHub has no compare-and-swap for labels.
 * The claim takes back only what it added, and writes no claim record.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { claimRow } from "../../row-claim-program.ts";
import type { ReasonRecord } from "../../row-claim.types.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowsWorld } from "../../plugins/fakes/code-host-rows.ts";

const ROW = 2378;
const MINE = "worker-4";
const RIVAL = "worker-5";

afterEach(() => forgetActivation());

/** The fake code host, on which the rival's label lands right after this session's labels are written; `posted` counts the comments written. */
function raceAgainstRival() {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  world.rows.set(ROW, fakeRow(world, ROW, { title: "A row", labels: ["ready"] }));
  for (const read of ["bodyAndLabelsOf", "blockedByOf"]) world.failures.set(read, new Error("simulated: this fixture answers no body and no blockedBy"));
  const posted: unknown[] = [];
  substituteCodeHost(racing(host, world, posted));
  return { world, posted };
}

/**
 * `host` with its label write followed by the rival's label, and its comment write noted.
 * @param host the fake code host
 * @param world its rows
 * @param posted where each comment written is noted
 */
function racing(host: ReturnType<typeof createFakeCodeHost>, world: FakeRowsWorld, posted: unknown[]) {
  const rows = host.rows!;
  const setRowLabels: typeof rows.setRowLabels = (request) => {
    rows.setRowLabels(request);
    landRival(world);
  };
  const postRowComment: typeof rows.postRowComment = (request) => {
    posted.push(request);
    return rows.postRowComment(request);
  };
  return { ...host, rows: { ...rows, setRowLabels, postRowComment } };
}

function landRival(world: FakeRowsWorld): void {
  const { labels } = world.rows.get(ROW)!;
  if (labels.includes(`session:${MINE}`) && !labels.includes(`session:${RIVAL}`)) labels.push(`session:${RIVAL}`);
}

const noRun = () => {
  throw new Error("the claim's `run` is for `git` and the board snapshot: nothing here needs it");
};

test("a claim that another session's label lands on before the re-read is refused by name, takes its own labels back and records nothing", () => {
  const race = raceAgainstRival();
  const result = claimRow(ROW, MINE, { run: noRun as never, moveStatus: () => ({ moved: true }) });
  assert.equal(result.claimed, false, JSON.stringify(result));
  assert.match((result as ReasonRecord).reason, new RegExp(`lost a race to ${RIVAL}`));
  const labels = race.world.rows.get(ROW)!.labels;
  assert.equal(labels.includes(`session:${MINE}`), false, "its own session label is taken back");
  assert.ok(labels.includes(`session:${RIVAL}`), "the rival's is left");
  assert.ok(labels.includes("in-progress"), "and the label the rival's claim needs");
  assert.deepEqual(race.posted, [], "a lost claim writes no claim record");
});
