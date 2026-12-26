// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every row is the fake code host's, seeded in memory; nothing spawns `gh`
/**
 * a11ign/agent-org#1216: A TREE'S ROW IS READ IN THE REPOSITORY THE TREE BELONGS TO, NEVER IN THE PRIMARY'S.
 *
 * The incident: `wt-agent-org-1159` was refused removal on `a11ign/a11ign#1159`, a MERGED row of another repository that happened to
 * carry a `session:` label. The primary's number was read for a tree whose row is in agent-org, so a dead claim was never released.
 *
 * A11-160 (step 9): the rows are the fake code host's -- the primary's in the world's own rows, agent-org's among its foreign rows, keyed
 * `repo#row` -- and the world records which `repo#row` was asked about (`world.calls`). The `gh` seam of `claimRefusal` / `rowsClosed` is the
 * executor handed to the code host, which the fake ignores. What `defaultGh` makes of a runner that fails is held at the end.
 */
import { afterEach, test } from "node:test";
import { claimRefusal, defaultGh, rowsClosed, treeRepository } from "./worktree-removal.ts";
import type { Tracker } from "../project/project-config.types.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import type { FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";
import type { Gh, GhRunner, ReasonHolder, RunnerWithHolder, SeededRow } from "./worktree-removal.types.ts";
import assert from "node:assert/strict";

afterEach(() => forgetActivation());

const PRIMARY = "a11ign/a11ign";
const TRACKERS: Tracker[] = [
  { key: "", repo: PRIMARY, board: { owner: "a11ign", number: 1 } },
  { key: "agent-org", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 2 } },
];

/** The executor the removers hand the code host: the fake acts on its own state, so a call that reaches it is a bug. */
const gh: Gh = () => {
  throw new Error("the fake acts on its own state: no run is made");
};

/** The fake code host, installed, holding `rows` keyed `repo#row` (the primary's are the world's own, any other repository's are foreign). Answers the world, and which `repo#row` was asked about. */
function seeded(rows: Record<string, SeededRow>) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = PRIMARY;
  for (const [key, spec] of Object.entries(rows)) seedRow(world, key, spec);
  substituteCodeHost(host);
  const asked = (): string[] => world.calls.filter((call) => call.startsWith("rowStateAndLabelsOf ")).map((call) => call.slice("rowStateAndLabelsOf ".length));
  return { world, asked };
}

function seedRow(world: FakeRowsWorld, key: string, spec: SeededRow) {
  const { state, labels = [] } = spec;
  const [repository, number] = key.split("#", 2);
  const row = fakeRow(world, Number(number), { state: state as "OPEN" | "CLOSED", labels });
  if (repository === PRIMARY) world.rows.set(row.number, row);
  else world.foreignRows.set(key, row);
}

const ATOMAUT_TREE = { path: "/home/agent/repos/wt-agent-org-1159", branch: "agent/some-slug-1159" };

test("a row with the same number in the primary is not read for an atomaut tree", () => {
  const { asked } = seeded({
    [`${PRIMARY}#1159`]: { state: "OPEN", labels: ["session:worker-judge"] },
    "a11ign/agent-org#1159": { state: "OPEN", labels: [] },
  });
  assert.deepEqual(claimRefusal(ATOMAUT_TREE, { gh, trackers: TRACKERS }), { refused: false });
  assert.deepEqual(asked(), ["a11ign/agent-org#1159"]);
});

test("a claim held in atomaut refuses the atomaut tree, and the primary's row is not read", () => {
  const { asked } = seeded({
    [`${PRIMARY}#1159`]: { state: "OPEN", labels: ["session:worker-judge"] },
    "a11ign/agent-org#1159": { state: "OPEN", labels: ["session:worker-agent-org-1159"] },
  });
  const verdict = claimRefusal(ATOMAUT_TREE, { gh, trackers: TRACKERS });
  assert.equal(verdict.refused, true);
  assert.match((verdict as ReasonHolder).reason, /row #1159, which still carries session:worker-agent-org-1159/);
  assert.deepEqual(asked(), ["a11ign/agent-org#1159"]);
});

test("a primary tree is read in the primary", () => {
  const { asked } = seeded({
    [`${PRIMARY}#1159`]: { state: "OPEN", labels: ["session:worker-judge"] },
    "a11ign/agent-org#1159": { state: "OPEN", labels: [] },
  });
  assert.equal(claimRefusal({ path: "/home/agent/repos/wt-1159", branch: "agent/some-slug-1159" }, { gh, trackers: TRACKERS }).refused, true);
  assert.deepEqual(asked(), [`${PRIMARY}#1159`]);
});

test("a tree naming a key no tracker declares is refused as undeterminable, and no row is read", () => {
  const { asked } = seeded({ [`${PRIMARY}#1159`]: { state: "OPEN", labels: [] } });
  const verdict = claimRefusal({ path: "/home/agent/repos/wt-nowhere-1159", branch: "agent/some-slug-1159" }, { gh, trackers: TRACKERS });
  assert.equal(verdict.refused, true);
  assert.match((verdict as ReasonHolder).reason, /could not be determined/);
  assert.deepEqual(asked(), [], "a number read in the primary would answer for a different row");
  assert.deepEqual(treeRepository({ path: "/home/agent/repos/wt-nowhere-1159" }, TRACKERS), { undetermined: "/home/agent/repos/wt-nowhere-1159 names tracker `nowhere`, which no tracker declares, so its row's repository could not be determined" });
});

test("a closed primary row does not close an open atomaut row of the same number", () => {
  seeded({
    [`${PRIMARY}#1159`]: { state: "CLOSED" },
    "a11ign/agent-org#1159": { state: "OPEN" },
  });
  assert.deepEqual(rowsClosed(ATOMAUT_TREE, { gh, trackers: TRACKERS }), { closed: false, reason: "row #1159 is open, so the stamp is not stale (#3850)" },
    "the primary's #1159 is closed: only agent-org's open one can have answered");
});

/** Installs a code host whose runner (the one `defaultGh` asks for) is `runner`, and records the policy it was asked for. */
function withRunner(runner: GhRunner) {
  const host = createFakeCodeHost();
  const asked: unknown[] = [];
  (host.rows as RunnerWithHolder).runnerWith = (request: unknown) => { asked.push(request); return runner; };
  substituteCodeHost(host);
  return asked;
}

const VIEW = ["issue", "view", "5", "--repo", "o/r", "--json", "state"];

test("defaultGh asks the code host for a runner that keeps what gh prints on stderr to the failure, and answers its text as it is", () => {
  const asked = withRunner((arguments_) => (arguments_ === VIEW ? '{"state":"OPEN"}\n' : ""));
  assert.equal(defaultGh(VIEW), '{"state":"OPEN"}\n');
  assert.deepEqual(asked, [{ echo: false }], "stderr is not let through to this process's own: it was captured by the spawn this replaced");
});

test("defaultGh reads a command that failed as it always did here: its first three words, its status and what it said", () => {
  withRunner(() => { throw Object.assign(new Error("Command failed: gh issue view 5 ..."), { status: 4, stderr: "  HTTP 502: bad gateway\n" }); });
  assert.throws(() => defaultGh(VIEW), { message: "gh issue view 5 exited 4: HTTP 502: bad gateway" });
  withRunner(() => { throw Object.assign(new Error("spawnSync gh ENOENT"), { status: null, stderr: "" }); });
  assert.throws(() => defaultGh(VIEW), { message: "gh issue view 5 exited null: " }, "a gh that could not start has no status");
});

test("defaultGh rethrows what is not a command that failed as it is: a code host with no rows is told by name, not as an exit", () => {
  const refusal = new Error("row mode needs a code host that implements rows: x does not");
  withRunner(() => { throw refusal; });
  assert.throws(() => defaultGh(VIEW), (thrown) => thrown === refusal);
});
