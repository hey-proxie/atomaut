/**
 * Nothing here removes a hold's label.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { holdOverFake } from "../plugins/fakes/pulls/pr-hold-cli.test.support.ts";
import type { HoldPull } from "../plugins/fakes/pulls/pr-hold-cli.types.ts";
import { WAIT_MARKER } from "../wait-condition/declared-waits.ts";
import type { CycleShape } from "./pr-hold.types.ts";

const directory = mkdtempSync(join(tmpdir(), "hold-holders-"));
after(() => rmSync(directory, { recursive: true, force: true }));
const REPO = "a11ign/agent-org";
const FIRST_REPO = "a11ign/a11ign";
const PROJECT = { first: FIRST_REPO, keyed: { "agent-org": REPO } };
const HELD_PR = 1365;
const TARGET_ROW = 1325;
const CLOSER_PR = 1378;
const HELD_REF = `${REPO}#${HELD_PR}`;

/**
 * `product-manager` takes a hold on agent-org#1365 with `argv` over the fake code host. #1325 is an open row, closed by the open pull request #1378, and the held #1365 waits `closed #1325`;
 * `closerBody` is #1378's body, and `heldBody` the held pull request's. `closer: false` leaves #1378 unreadable (GitHub lists it as closing #1325, the code host has none of it).
 * @param shape the bodies of the held and closing pull requests, and whether the closing one can be read
 * @param shape.closerBody the closing pull request's body
 * @param shape.heldBody the held pull request's body
 * @param shape.closer whether the closing pull request can be read
 * @param argv the arguments of the take, after the held pull request's number
 */
async function cycleTake(shape: CycleShape, ...argv: string[]) {
  const { closerBody = "", heldBody = "", closer = true } = shape;
  const pulls: Record<number, HoldPull> = { [HELD_PR]: { labels: ["ready"], body: heldBody, armed: true } };
  if (closer) pulls[CLOSER_PR] = { body: closerBody, closes: [TARGET_ROW] };
  const run = await holdOverFake(PROJECT, { home: REPO, repos: { [REPO]: {
    pulls,
    rows: { [TARGET_ROW]: { labels: ["ready"] } },
    closingUnread: closer ? {} : { [`${REPO}#${TARGET_ROW}`]: [{ number: CLOSER_PR, repo: REPO }] },
  } } }, String(HELD_PR), "--repo-key=agent-org", "--session=product-manager", ...argv);
  const held = run.repos[REPO];
  return { ...run, written: held.written, held: held.pulls[HELD_PR] };
}

test("REFUSED (#1396): `closed #1325` where #1325's open pull request #1378 waits `merged #1365` is refused, the cycle named, and nothing written", async () => {
  const refused = await cycleTake({ closerBody: "Closes #1325\n\nWaiting-for: merged #1365" }, "--until=closed #1325");
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /^REFUSING --until="closed #1325": the hold would close a cycle, a11ign\/agent-org#1365, which waits on a11ign\/agent-org#1325, which waits on a11ign\/agent-org#1378, which waits on a11ign\/agent-org#1365: each waits on the next/m);
  assert.match(refused.stderr, /--until=manual/);
  assert.deepEqual(refused.written, [], "no label, no marker, no merge");
  assert.deepEqual(refused.held.labels, ["ready"], "the held pull request carries no hold");
  assert.deepEqual(refused.held.comments, [], "and no marker");
  assert.equal(refused.held.armed, true, "and it was not disarmed");
  assert.deepEqual(refused.asked, [
    `holdTargetRowOf ${REPO}#${TARGET_ROW}`,
    `pullRequestFieldsOf body ${HELD_REF}`,
    `pullRequestFieldsOf body,comments ${REPO}#${CLOSER_PR}`,
  ], "the reads the decision needs, and nothing after the refusal");
});

test("REFUSED (#1396): the same cycle through the row the held pull request closes: #1365 closes #1300, and #1378 waits `closed #1300`", async () => {
  const refused = await cycleTake({ closerBody: "Closes #1325\n\nWaiting-for: closed #1300", heldBody: "Closes #1300" }, "--until=closed #1325");
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /would close a cycle, a11ign\/agent-org#1365, which waits on a11ign\/agent-org#1325, which waits on a11ign\/agent-org#1378, which waits on a11ign\/agent-org#1300, which waits on a11ign\/agent-org#1365/);
  assert.deepEqual(refused.written, []);
});

test("CONTROL (#1396): the same hold is TAKEN when #1378 waits on a third row, and when #1378 cannot be read (a NOTE, not a refusal)", async () => {
  const third = await cycleTake({ closerBody: "Closes #1325\n\nWaiting-for: merged #1300" }, "--until=closed #1325");
  assert.equal(third.status, 0, third.stderr);
  assert.deepEqual(third.held.labels, ["ready", "hold:product-manager", "rearm-on-release"]);
  assert.deepEqual(third.held.comments, [`${WAIT_MARKER}\nHeld by \`product-manager\`.\nWaiting-for: closed #1325`]);

  const unreadable = await cycleTake({ closer: false }, "--until=closed #1325");
  assert.equal(unreadable.status, 0, unreadable.stderr);
  assert.match(unreadable.stderr, /^NOTE: could not read a11ign\/agent-org#1378, a pull request that closes a11ign\/agent-org#1325/m);
  assert.deepEqual(unreadable.held.labels, ["ready", "hold:product-manager", "rearm-on-release"], "the hold is taken as asked");
});
