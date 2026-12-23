// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer from a world held in memory; nothing here reaches `gh` or the network (A11-160, step 6)
/**
 * The closed-claim read goes over REST, not GraphQL: the GraphQL pool of the account that runs the tick can run dry, while REST (`core`) on the same token does not. Every case calls `readClosedClaimedRows` itself.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow } from "./plugins/fakes/code-host-rows.ts";
import { readClosedClaimedRows } from "./work-gate/causes/rows-claims-closed.ts";

const CLAIM = ["in-progress", "started", "session:worker-5011"];

afterEach(() => forgetActivation());

const row = ({ rowsWorld, number, state, labels, comments = [] }: { rowsWorld: ReturnType<typeof world>["world"]; number: number; state: FakeRow["state"]; labels: string[]; comments?: string[]; }) => {
  rowsWorld.rows.set(number, fakeRow(rowsWorld, number, { state, labels, closedAt: state === "CLOSED" ? "2026-10-12T19:00:00Z" : null,
    comments: comments.map((body, at) => ({ id: at + 1, body, createdAt: "2026-10-12T19:30:00Z", author: "a11ign-ai-workers" })) }));
};
/** The fake code host in place, and its world; `request` records what each closed-claim read was asked. */
function world() {
  const host = createFakeCodeHost();
  const asked: { repo: string; aim: string | undefined; numbers: number[] }[] = [];
  const read = host.rows!.closedClaimedRowsOf;
  host.rows!.closedClaimedRowsOf = (request) => { asked.push({ repo: request.repo, aim: request.aim, numbers: request.numbers }); return read(request); };
  substituteCodeHost(host);
  return { world: host.rowsWorld, asked };
}
const refusal = (stderr: string) => Object.assign(new Error("Command failed: gh api"), { status: 1, stderr });

test("#1113 (1) a closed claimed row comes back with its labels, its last comments and the pull request that cross-referenced it", () => {
  const { world: rowsWorld } = world();
  row({ rowsWorld, number: 5011, state: "CLOSED", labels: CLAIM, comments: ["the claim record"] });
  rowsWorld.gate.crossReferences.set(5011, [{ number: 412, headRefName: "agent/a-fix-5011", title: "the fix" }]);
  assert.deepEqual(readClosedClaimedRows([5011], undefined, undefined, () => assert.fail("nothing is refused")), [{ number: 5011, labels: CLAIM.map((name) => ({ name })),
    comments: [{ body: "the claim record", createdAt: "2026-10-12T19:30:00Z", author: { login: "a11ign-ai-workers" } }],
    closedByPullRequestsReferences: [{ number: 412, headRefName: "agent/a-fix-5011", title: "the fix" }] }]);
});

test("#1113 (2) an open row, a closed row without the claim and an absent row are dropped, and an absent row is no claim, not a refusal", () => {
  const { world: rowsWorld } = world();
  row({ rowsWorld, number: 5011, state: "OPEN", labels: CLAIM });
  row({ rowsWorld, number: 5012, state: "CLOSED", labels: ["started"] });
  const log: string[] = [];
  assert.deepEqual(readClosedClaimedRows([5011, 5012, 5013], undefined, undefined, (line) => log.push(line)), []);
  assert.deepEqual(log, [], "an absent row (HTTP 404) is no claim, not a refusal");
});

function assertRefusalLogged(rowsWorld: ReturnType<typeof world>["world"], why: string) {
  rowsWorld.failures.set("closedClaimedRowsOf", refusal(why));
  const log: string[] = [];
  assert.equal(readClosedClaimedRows([5011], undefined, undefined, (line) => log.push(line)), null, "a refusal is UNREAD, not an empty list");
  assert.ok(log.some((line) => new RegExp(`^closed-claim: the read of \\S+ was refused: ${why}\\n$`).test(line)), JSON.stringify(log));
}

test("#1113 (3, 4) a refused read answers null and says why on the log, whichever of its reads GitHub refused: a closed claimed row whose record cannot be read is not returned without it", () => {
  const { world: rowsWorld } = world();
  row({ rowsWorld, number: 5011, state: "CLOSED", labels: CLAIM, comments: ["the claim record"] });
  for (const why of ["HTTP 502: Bad Gateway", "HTTP 503: comments"]) assertRefusalLogged(rowsWorld, why);
  rowsWorld.failures.clear();
  assert.equal(readClosedClaimedRows([5011], undefined, undefined, () => assert.fail("nothing is refused"))?.length, 1, "CONTROL: the same world unrefused is read");
});

test("#1113 (5) CONTROL: every listed row open returns [], not null, and logs nothing", () => {
  const { world: rowsWorld } = world();
  row({ rowsWorld, number: 5011, state: "OPEN", labels: CLAIM });
  row({ rowsWorld, number: 5012, state: "OPEN", labels: CLAIM });
  const log: string[] = [];
  assert.deepEqual(readClosedClaimedRows([5011, 5012], undefined, undefined, (line) => log.push(line)), []);
  assert.deepEqual(log, []);
});

test("#1113 (6) a keyed tracker's rows are read in that tracker's repository (the read is aimed at it) and tagged with it", () => {
  const { world: rowsWorld, asked } = world();
  row({ rowsWorld, number: 730, state: "CLOSED", labels: ["in-progress", "session:worker-agent-org-730"], comments: ["the claim record"] });
  const tracker = { key: "agent-org", repo: "a11ign/agent-org" };
  const rows = readClosedClaimedRows([730], undefined, tracker, () => assert.fail("nothing is refused"));
  assert.deepEqual(rows?.map((claimed) => [claimed.number, claimed.tracker]), [[730, tracker]]);
  assert.deepEqual(asked, [{ repo: tracker.repo, aim: tracker.repo, numbers: [730] }], "asked of the tracker's repository and aimed at it");
  readClosedClaimedRows([730], undefined, undefined, () => assert.fail("nothing is refused"));
  assert.equal(asked[1].aim, undefined, "CONTROL: the home tracker's read is aimed nowhere, as it always was");
});
