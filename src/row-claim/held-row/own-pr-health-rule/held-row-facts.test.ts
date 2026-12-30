/** Tests of `held-row-facts.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { crossRef,fleet } from "../../../packaging/row-claim-own-pr-health-rule/declared-delivery.test.support.ts";
import { dependenciesOf,fakeWorld, heldRow } from "../../../packaging/row-claim-own-pr-health-rule/own-pr-health-fixture.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { fakeRow } from "../../../plugins/fakes/code-host-rows.ts";
import { lookupOtherHeldIssues, lookupRowShape } from "./held-row-facts.ts";

afterEach(() => forgetActivation());

test("#2026: a DIRECTORY Region entry covers the file beneath it, because `regionCovers` says so", () => {
  const { rows } = fleet({ region: "packages/agent-org/host/", timelineNodes: [
    crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" })],
  filePaths: { 2011: ["packages/agent-org/host/x.mjs"] } });
  assert.equal(rows?.[0].deliveringPr?.proposesRegionPath, true);
});

test("#989: the held population is this session's own rows -- another session's do not count", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 908 });
  heldRow({ world, session: "worker-capture", number: 912 });
  world.rows.set(915, fakeRow(world, 915, { labels: ["in-progress"] }));
  assert.deepEqual(lookupOtherHeldIssues("worker-judge", 989, dependenciesOf(world)), [908],
    "another session's row and a row no session holds are in the answer and are not this session's");
});

test("#989: the row being claimed is never checked against itself", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 989 });
  heldRow({ world, session: "worker-judge", number: 908 });
  assert.deepEqual(lookupOtherHeldIssues("worker-judge", 989, dependenciesOf(world)), [908]);
});

test("#989: the Region reading DELEGATES to the tree's own parser -- it is not a second reading", () => {
  const world = fakeWorld();
  const shapeFor = (region: string) => {
    heldRow({ world, session: "worker-judge", number: 989, over: { body: `## Region\n\n${region}\n` } });
    return lookupRowShape(989, dependenciesOf(world));
  };
  assert.equal(shapeFor("```\nscripts/row-claim/own-pr-health-rule.ts\n```")?.declaresPaths, true);
  assert.equal(shapeFor("```\nscripts/git-hooks/pre-push\n```")?.declaresPaths, true, "#999's fenced "
    + "extensionless path -- #911's own Region, which declared nothing before PR #1005 merged");
  assert.equal(shapeFor("packages/control/ansible/")?.declaresPaths, true, "#941's directory item");
  assert.equal(shapeFor("Whatever it needs under `docs/`, and the ruling on the row.")?.declaresPaths, false);
});

test("#989: the parent reading is GitHub's own sub-issue link, counted", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 908, over: { body: "## Region\n\n```\neslint.config.js\n```\n" } });
  world.rules.subIssues.set(908, 2);
  assert.equal(lookupRowShape(908, dependenciesOf(world))?.subIssues, 2);
});
