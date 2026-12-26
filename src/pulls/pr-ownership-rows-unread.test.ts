// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure: `withPrOwners`, `ownerOfPr` and `unresolvedOwnerEvents` over in-memory rows and pull requests; nothing here reaches `gh`, `git` or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { withPrOwners } from "../work-gate/pr-owners.ts";
import { ownerOfPr } from "../work-gate/pr-orders/pr-gate-readings.ts";
import { unresolvedOwnerEvents } from "./pr-ownership.ts";

const row = (number: number, ...labels: string[]) => ({ number, labels: labels.map((name) => ({ name })) });
/** Open rows the gate read: #4437 is an unrelated open one; #4624 is NOT among them (closed). */
const OPEN = [row(4437, "in-progress", "session:worker-4437")];
/** worker-4437 is live; worker-4624 has ended, so the label on the pull request below is one that names a dead session. */
const IO = { agents: () => ["worker-4437"], ended: () => new Map([["worker-4624", 1]]), say: () => {} };

/** Its label names worker-4624, which ended, and it closes #4624, which is closed: the owner is gone and the rows say so. */
const ENDED_PR = {
  number: 4626, headRefName: "agent/failure-class-owner-unresolved-4624", labels: [{ name: "session:worker-4624" }], closingIssuesReferences: [{ number: 4624 }],
};
/** No label, branch `fix-typo`, no row named: nobody can be named for it from any rows. */
const UNOWNED_PR = { number: 9, headRefName: "fix-typo", labels: [], closingIssuesReferences: [] };

/** The ladder over `prs` with `rows` read, then the events `unresolvedOwnerEvents` records for it, and what it said about the ones it left out. */
function tickFor(prs: unknown[], rows: unknown[]) {
  const said: string[] = [];
  const owned = withPrOwners(prs as never, rows as never, { stampOf: () => null, io: IO as never });
  const events = unresolvedOwnerEvents(owned, ownerOfPr, { homeRepo: "a11ign/agent-org", say: (line) => { said.push(line); } });
  return { owned, events, said };
}

test("a tick that read no open rows records no owner-unresolved failure for a pull request whose owner ended, and says why", () => {
  const { owned, events, said } = tickFor([ENDED_PR], []);
  assert.equal(ownerOfPr(owned[0]).source, "ceo", "the ladder reached ceo, so the emptiness of the recorder is the flag's doing and not the ladder's");
  assert.deepEqual(events, [], "an unread tick is not an owner-unresolved failure");
  assert.deepEqual(said, ["owner-unresolved: 1 pull request(s) not recorded, the open rows were not read this tick"]);
});

test("the same pull request with one unrelated open row read resolves owner-gone and records nothing", () => {
  const { owned, events, said } = tickFor([ENDED_PR], OPEN);
  assert.equal(ownerOfPr(owned[0]).source, "owner-gone");
  assert.deepEqual(events, []);
  assert.deepEqual(said, [], "nothing was left out, so nothing is said");
});

test("control: an unlabelled pull request naming no row, with rows read, still records owner-unresolved", () => {
  const { owned, events, said } = tickFor([UNOWNED_PR], OPEN);
  assert.equal(ownerOfPr(owned[0]).source, "ceo");
  assert.deepEqual(events, [{ classKey: "owner-unresolved", ref: "a11ign/agent-org#9" }]);
  assert.deepEqual(said, []);
});
