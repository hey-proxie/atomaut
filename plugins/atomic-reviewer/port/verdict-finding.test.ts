// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { portWhereGateLoads } from "../port.ts";
import { PR_URL, verdictFileIn, H1, H2, verdictLine, verdictPort } from "./port-fixture.ts";

test("a verdict file is found by what it says, in the checkout or one folder down, for the head it names, and the newest one wins", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("reviewer-tree-");
  mkdirSync(join(tree, "sub"));
  mkdirSync(join(tree, "node_modules"));
  writeFileSync(join(tree, "notes.md"), "not a verdict\n");
  writeFileSync(join(tree, "old-head.md"), `${verdictLine(H2, "convinced")}\n`);
  writeFileSync(join(tree, "node_modules", "skipped.md"), `${verdictLine(H1, "convinced")}\n`);
  writeFileSync(join(tree, "verdict-7.md"), `${verdictLine(H1, "convinced")}\n`);
  utimesSync(join(tree, "verdict-7.md"), new Date(1_000), new Date(1_000));
  writeFileSync(join(tree, "sub", "verdict.md"), `${verdictLine(H1, "not convinced")}\n`);
  assert.equal(verdictFileIn(tree, 7, H1), join(tree, "sub", "verdict.md"), "the newer of the two files for the head, one folder down");
  assert.equal(verdictFileIn(tree, 7, H2), join(tree, "old-head.md"), "a file for the head it names");
  assert.equal(verdictFileIn(tree, 8, H1), null, "none for another pull request");
  assert.equal(verdictFileIn(join(tree, "missing"), 7, H1), null, "none in a checkout that is not there");
});

test("HEY-275: why a reviewer could give no verdict is read from its seat's checkout, for the head it names, and a pull request with no seat has none", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("reviewer-blocked-");
  writeFileSync(join(tree, "review-blocked.json"), JSON.stringify({ head: H1, fault: "environment", command: "pnpm test", reason: "read-only" }));
  const { port } = verdictPort(tree);
  const read = port.blockedOf!({ pr: PR_URL, head: H1 });
  assert.ok(read !== null && "reason" in read && read.reason === "read-only");
  assert.equal(port.blockedOf!({ pr: PR_URL, head: H2 }), null);
  assert.equal(port.blockedOf!({ pr: "https://example.com/no/pull", head: H1 }), null);
  assert.equal(portWhereGateLoads(port, () => "the gate does not load").blockedOf!({ pr: PR_URL, head: H1 }), null);
});

test("A11-290: the copy the door keeps of a refused verdict is found where the reviewer's own file is, so the result survives the reviewer deleting its file", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("reviewer-refused-");
  const text = `${verdictLine(H1, "not convinced")}\n\nThe limit is still exceeded.\n`;
  writeFileSync(join(tree, "refused-verdict.md"), text);
  assert.equal(verdictFileIn(tree, 7, H1), join(tree, "refused-verdict.md"), "the reviewer deleted verdict.md; the door's copy is what is left");
});
