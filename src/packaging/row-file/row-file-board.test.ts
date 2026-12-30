/**
 * Imports `row-file.ts`, which spawns `gh`; true of the IMPORT and false of the CALL. The readers and writers that are another step's are injected, so no test lets a real spawn happen.
 * The Status move is told it succeeded, so the read-back is the only thing standing between a filing and a false "filed and boarded".
 */
/**
 * #3330: `row-file --board=<n> --lane=<owner>` boards a row that ALREADY EXISTS (a11ign/a11ign#3328's sweep
 * of `regression` rows filed under `github.token`, which cannot resolve Project 1) and leaves a boarded
 * row alone.
 *
 * The fake row is a small state machine, so each assertion reads what the act WROTE rather than a
 * hand-written second fixture: `item-add` puts it on the board, `moveStatus` sets the Status, and
 * `gh issue edit --add-label` adds to the labels it already had.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { PROJECT_NUMBER } from "../../board-snapshot/board-project.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { present } from "../../lib/present.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { type FakeRow, fakeRow as worldRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { boardArgvRefusal, boardFromArgv } from "../../row-file/roadmap-and-milestone-checks/board-existing.ts";
import { ensureLabelsOn, moveTrackerStatus } from "../../row-file/roadmap-and-milestone-checks/board-writes.ts";
import { createIssueForRow } from "../../row-file/roadmap-and-milestone-checks/filing-a-row.ts";
import { boardRow } from "../../row-file/row-file.ts";
import { unverifiedFilingFields } from "../../row-file/title-kind-and-label-refusals/filing-read-back.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import type { BoardSnapshot, Captured, FakeGitHubOptions, FakeRowOptions, ItemAdd, LabelEdit, RedirectedStreams, RepositoryOnly, RepositoryScope } from "./row-file-board.types.ts";
import type { CapturedWork } from "./row-file-roadmap.types.ts";

afterEach(() => forgetActivation());

/** Region says the deliverable is not a commit, so the body passes the filing rule in any checkout. */
const CLAIMABLE_BODY = "## Region\n\nits deliverable is not a commit\n\n"
  + "## Acceptance\n\n```\nnode --test x\n```\n\n"
  + "## Open-check\n\n```\ngh issue view 3329 --json state\n```\n";
const NO_OPEN_CHECK = CLAIMABLE_BODY.replace(/## Open-check[\s\S]*$/, "");

const LANES = () => ({ lanes: [{ lane: "ceo", owner: "ceo", branchPrefixes: [], paths: [] }] }) as never;

test("#3330 ACCEPTANCE 1: an existing row NOT on the board is boarded -- item-add, then Status Ready, then "
  + "`ready` and `lane:<owner>` ADDED to the labels it had, in that order, and the read-back confirms all three", () => {
  const { row, deps } = fakeRow();
  const outcome = board(["--board=3329", "--lane=ceo", "--session=worker-3328"], deps);
  assert.equal(outcome.code, 0, outcome.err);
  assert.deepEqual(row.writes, ["item-add", "status:Ready", "labels"],
    "the label goes on LAST (#844): `ready` before a Status trips #747's floor on the row itself");
  assert.deepEqual(row.labels, ["regression", "out-of-release", "ready", "lane:ceo"],
    "the labels it already carried are kept: an additive edit, never the full-set PUT");
  assert.equal(row.status, "Ready");
  assert.match(outcome.out, /#3329 boarded/);
});

for (const status of ["Backlog", "Ready", "In progress"]) {
  test(`#3330 ACCEPTANCE 2: a row already on the board in Status "${status}" is left alone -- no item-add, `
    + "no Status write, no label write, exit 0, and it says so", () => {
    const { row, deps } = fakeRow({ status, labels: ["regression", "in-progress"] });
    const outcome = board(["--board=3329", "--lane=any"], deps);
    assert.equal(outcome.code, 0, outcome.err);
    assert.deepEqual(row.writes, []);
    assert.equal(row.status, status);
    assert.deepEqual(row.labels, ["regression", "in-progress"]);
    assert.match(outcome.out, new RegExp(`already boarded .*Status "${status}"`));
  });
}

test("#3330 ACCEPTANCE 2: a CLAIMED row that is already on the board is left alone, not refused", () => {
  const { row, deps } = fakeRow({ status: "In progress", labels: [CLAIM_LABEL] });
  assert.equal(board(["--board=3329", "--lane=any"], deps).code, 0);
  assert.deepEqual(row.writes, []);
});

/** The fake row for `options` and the result of boarding it. */
function runBoardOn(options: Parameters<typeof fakeRow>[0]) {
  const { row, deps } = fakeRow(options);
  const outcome = board(["--board=3329", "--lane=any"], deps);
  return { row, outcome };
}

/**
 * A row for the fake code host, with `options` for its labels, state, body and Status. A `status` left out is off the board, and a string is the Status the row already carries.
 * The writes are recorded as they reach the code host, since the tests assert their order.
 * @param options the row's labels, state, body and Status, and the failures to simulate
 * @param options.labels the labels the row carries
 * @param options.state whether the row is open or closed
 * @param options.body the row's body
 * @param options.status the Status the row carries on the board, or left out when it is off the board
 * @param options.unreadableBoard true when the board's Status cannot be read
 * @param options.statusMoveFails true when the Status move fails
 */
function fakeRow(options: FakeRowOptions = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  const held = worldRow(world, 3329, { labels: [...(options.labels ?? ["regression", "out-of-release"])], body: options.body ?? CLAIMABLE_BODY, onBoard: options.status !== undefined, boardStatus: options.status ?? null });
  world.rows.set(3329, held);
  substituteCodeHost(host);
  const row = { get labels() { return held.labels; }, get status() { return held.boardStatus; }, writes: [] as string[] };
  const code = host.rows;
  const addToProject = code.addRowToProject;
  code.addRowToProject = (request) => { row.writes.push("item-add"); addToProject(request); };
  const addLabels = code.addLabelsToRowIn;
  code.addLabelsToRowIn = (request) => { row.writes.push("labels"); addLabels(request); };
  const setLabels = code.setRowLabels;
  code.setRowLabels = (request) => { row.writes.push("label-set"); setLabels(request); };
  const dependencies = {
    run: (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); },
    fetchBoardStatus: () => {
      if (options.unreadableBoard) throw new Error("HTTP 502");
      return held.onBoard ? held.boardStatus : null;
    },
    fetchLabels: () => ({ number: 3329, title: "a regression", state: options.state ?? "OPEN", labels: [...held.labels] }),
    moveStatus: (_n: number, status: string) => {
      if (options.statusMoveFails) return { moved: false as const, reason: "GraphQL 500" };
      row.writes.push(`status:${status}`);
      held.boardStatus = status;
      return { moved: true as const };
    },
    ensureLabels: () => {},
    loadLanesConfig: LANES,
  };
  return { row, deps: dependencies, world };
}

/**
 * Runs `boardRow` and returns its exit code with what it printed.
 * @param argv the command line's arguments
 * @param dependencies the fake row's injected readers and writers
 */
function board(argv: string[], dependencies: ReturnType<typeof fakeRow>["deps"]) {
  return captured(() => boardRow(argv, dependencies as never));
}

function assertBoardArgvRefused(argv: string[]) {
  const { row, deps } = fakeRow();
  const outcome = board(argv, deps);
  assert.equal(outcome.code, 1, argv.join(" "));
  assert.deepEqual(row.writes, []);
}

function assertBadBoardFlagRefused(bad: string) {
  const { row, deps } = fakeRow();
  assert.equal(board([bad, "--lane=any"], deps).code, 1);
  assert.deepEqual(row.writes, []);
}

/** Runs `body` with stdout and stderr captured: its result, and what it printed. */
function captured<T>(body: CapturedWork<T>): Captured<T> {
  const { output, restore } = redirectStreams();
  try {
    const code = body();
    return { code, out: output.out, err: output.err };
  } finally {
    restore();
  }
}

/** Sends what stdout and stderr write into `output`; `restore` puts the real streams back. */
function redirectStreams(): RedirectedStreams {
  const output = { out: "", err: "" };
  const stdout = process.stdout.write.bind(process.stdout);
  const stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string) => { output.out += chunk; return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string) => { output.err += chunk; return true; }) as typeof process.stderr.write;
  const restore = () => {
    process.stdout.write = stdout;
    process.stderr.write = stderr;
  };
  return { output, restore };
}

const REFUSED_ROWS: [string, NonNullable<Parameters<typeof fakeRow>[0]>][] = [
  ["a closed row", { state: "CLOSED" }],
  ["a claimed row", { labels: ["regression", CLAIM_LABEL] }],
  ["a body the claim side would refuse (no Open-check)", { body: NO_OPEN_CHECK }],
];
for (const [name, options] of REFUSED_ROWS) {
  test(`#3330 ACCEPTANCE 3: ${name} changes nothing and exits 1`, () => {
    const { row, outcome } = runBoardOn(options);
    assert.equal(outcome.code, 1);
    assert.deepEqual(row.writes, []);
    assert.match(outcome.err, /refused by the same claimability rules as `--promote=`/);
  });
}

test("#3330 ACCEPTANCE 3: a board status that CANNOT BE READ refuses rather than boards", () => {
  const { row, deps } = fakeRow({ unreadableBoard: true });
  const outcome = board(["--board=3329", "--lane=any"], deps);
  assert.equal(outcome.code, 1);
  assert.deepEqual(row.writes, [], "absent and unreadable are different states");
  assert.match(outcome.err, /could not be read/);
});

test("#3330: a write that fails AFTER boarding began exits 2 and does not call a row somebody else filed 'FILED'", () => {
  const { deps } = fakeRow({ statusMoveFails: true });
  const outcome = board(["--board=3329", "--lane=any"], deps);
  assert.equal(outcome.code, 2);
  assert.match(outcome.err, /^row-file: Row #3329 \(filed by somebody else\) and added to Project/);
  assert.doesNotMatch(outcome.err, /FILED as/);
});

test("#3330: `--lane=` is required and must name a lane owner (or `any`); a typo is refused before ensureLabels can mint it", () => {
  for (const argv of [["--board=3329"], ["--board=3329", "--lane="], ["--board=3329", "--lane=typo"]]) assertBoardArgvRefused(argv);
});

test("#3330: `--board=` takes no flag but --lane= and --session=, and a malformed number refuses -- never files", () => {
  assert.equal(boardArgvRefusal(["--board=1", "--lane=any", "--session=s"]), null);
  assert.match(boardArgvRefusal(["--board=1", "--lane=any", "--title", "x"]) ?? "", /2 other\(s\) were given: --title, x/);
  assert.equal(boardFromArgv(["--board=3329"]), 3329);
  for (const bad of ["--board=", "--board=abc", "--board=0", "--board=-3"]) {
    assert.equal(boardFromArgv([bad]), null, bad);
    assertBadBoardFlagRefused(bad);
  }
  const stray = board(["--board=3329", "--lane=any", "--label=ready"], fakeRow().deps);
  assert.equal(stray.code, 1);
  assert.match(stray.err, /FILES NOTHING/);
});

test("#3330 BLOCKER: boardRow leaves a row that is on the board alone -- no item-add, so no duplicate Project 1 item -- with the default reader of the Status", () => {
  const { row, deps } = fakeRow({ status: "Ready" });
  const withDefaultReader = withoutKeys(deps, "fetchBoardStatus");
  const outcome = board(["--board=3329", "--lane=any"], withDefaultReader as never);
  assert.equal(outcome.code, 0, outcome.err);
  assert.deepEqual(row.writes, []);
  assert.match(outcome.out, /already boarded .*Status "Ready"/);
});

const HOME_TRACKER = { key: "", repo: "a11ign/a11ign", board: { owner: "a11ign", number: 1 } };
const ORG_TRACKER = { key: "agent-org", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 7 } };
const DORA = [
  { repo: "a11ign/a11ign", release: { kind: "tag" as const }, releasablePaths: ["packages/cli/"] },
  { repo: "a11ign/agent-org", release: { kind: "tag" as const }, releasablePaths: ["src/"] },
];
const CODE = [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }];
const TWO_TRACKERS = { tracker: [HOME_TRACKER, ORG_TRACKER], code: CODE, dora: DORA };
const ONE_TRACKER = { tracker: [HOME_TRACKER], code: CODE, dora: DORA };

const rowBody = (region: string) => `## Region\n\n\`\`\`\n${region}\n\`\`\`\n\n## Acceptance\n\n\`\`\`\nnode --test src/x.test.mjs\n\`\`\`\n\n`
  + "## Open-check\n\n```\ngh issue view 735 --json state\n```\n";
const ORG_ROW = rowBody("agent-org:src/row-file/row-tracker.ts");
const PRODUCT_ROW = rowBody("packages/cli/src/index.ts");
const OUT_OF_RELEASE_FLAGS = ["--label", "out-of-release"];
const CI_RESET = ["--milestone", "CI reset"];

function assertFilesToHomeBoard(region: string) {
  const outcome = fileRow({ argv: filing(rowBody(region), ...OUT_OF_RELEASE_FLAGS), declaration: ONE_TRACKER });
  assert.equal(outcome.code, 0, `${region}: ${outcome.err}`);
  assert.ok(!outcome.gh.spawned[0].includes("--repo"), region);
  assert.ok(outcome.gh.spawned[0].includes("--milestone"), `${region}: out-of-release still brings its milestone to the home tracker`);
  assert.deepEqual(outcome.gh.boards.keys().toArray(), ["a11ign/1"], region);
  assert.deepEqual(outcome.gh.ensured, ["a11ign/a11ign:backlog", "a11ign/a11ign:lane:any"], region);
}

/**
 * `createIssueForRow` with stdout and stderr captured.
 * @param options the filing's inputs
 * @param options.argv the command line's arguments
 * @param options.declaration the trackers the filing may name
 * @param options.github the fake code host of the filing, from `fakeGitHub`
 * @param options.extra the injected readers and writers that replace the fake's own
 */
function fileRow({ argv, declaration, github = fakeGitHub(), extra = {} }: { argv: string[]; declaration: typeof TWO_TRACKERS | typeof ONE_TRACKER; github?: ReturnType<typeof fakeGitHub>; extra?: Record<string, unknown>; }) {
  const { code, out, err } = captured(() => createIssueForRow(argv, { ...github.deps(extra), declaration } as never));
  return { code, out, err, ...github };
}

const boardKey = (owner: string, number: string | number) => `${owner}/${number}`;
const repositoryOfUrl = (url: string) => /github\.com\/([^/]+\/[^/]+)\//.exec(url)?.[1] ?? "";

/**
 * The fake code host seen as a small state machine, so each assertion reads what the filing WROTE: adding the issue to a board puts it on the board that names it, setting a Status sets that board's Status, label creates and
 * edits are recorded per repository, and the row `spawnGh` files is the row in the world of the repository it names. What the filing asks of the code host is recorded in `gh` by the operations it makes; `createIssueForRow`
 * is given the DEFAULT `moveStatus` of a non-home tracker, `ensureLabels` of a non-home repository and `fetchBoardStatus`, so what runs is the code a real filing runs. The home repository's labels and Status are the claim's
 * (`row-claim.ts`), so they are injected here. `reposNamedByWrites` counts only the writes, since the blast-radius check also reads every tracker's rows and every code repository's pull requests.
 * The home tracker's move is `moveProjectStatus`, whose board snapshot reads GitHub; another tracker's runs the REAL `moveTrackerStatus`.
 * @param options the board the item-add lands on, when it is not the one it names
 * @param options.itemAddLandsOn the board the item lands on
 * @param options.itemAddLandsOn.owner the owner of that board
 * @param options.itemAddLandsOn.number the number of that board
 */
function fakeGitHub(options: FakeGitHubOptions = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = HOME_TRACKER.repo;
  substituteCodeHost(host);
  const gh = { calls: [] as string[], spawned: [] as string[][], boards: new Map<string, BoardSnapshot>(),
    ensured: [] as string[], edits: [] as LabelEdit[], milestoneReads: [] as string[], itemAdds: [] as ItemAdd[],
    statusMoves: [] as number[], reposNamedByWrites: [] as string[] };
  const filedIn = new Map<string, FakeRow>();
  const labelsIn = (repository: string): string[] => [...(filedIn.get(repository)?.labels ?? [])];
  const code = host.rows;
  const addToProject = code.addRowToProject;
  code.addRowToProject = (request) => {
    gh.calls.push("addRowToProject");
    gh.itemAdds.push({ number: request.projectNumber, owner: request.owner });
    gh.reposNamedByWrites.push(repositoryOfUrl(request.url));
    const landed = options.itemAddLandsOn ?? { owner: request.owner, number: request.projectNumber };
    gh.boards.set(boardKey(landed.owner, landed.number), { repo: repositoryOfUrl(request.url), status: null });
    addToProject(request);
  };
  const setStatus = code.setProjectStatus;
  code.setProjectStatus = (request) => {
    gh.calls.push("setProjectStatus");
    gh.statusMoves.push(request.projectNumber);
    gh.reposNamedByWrites.push(repositoryOfUrl(request.url));
    const found = gh.boards.get(boardKey(request.owner, request.projectNumber));
    if (found === undefined) throw new Error("is not an item in project");
    found.status = request.status;
    setStatus(request);
  };
  const ensureLabel = code.ensureLabelIn;
  code.ensureLabelIn = (request) => { gh.calls.push("ensureLabelIn"); gh.ensured.push(`${request.repo}:${request.name}`); gh.reposNamedByWrites.push(request.repo); ensureLabel(request); };
  const addLabels = code.addLabelsToRowIn;
  code.addLabelsToRowIn = (request) => { gh.calls.push("addLabelsToRowIn"); gh.edits.push({ repo: request.repo, labels: request.labels }); gh.reposNamedByWrites.push(request.repo); addLabels(request); };
  const run = (_command: string, arguments_: string[]): string => {
    gh.calls.push(arguments_.join(" "));
    if (readsRowsByLabel(arguments_) !== null) return connectionOf([]);
    return "";
  };
  const moveStatus = (issueNumber: number, status: string, moving: { run: typeof run; tracker: typeof HOME_TRACKER }) => {
    if (moving.tracker.board.number !== HOME_TRACKER.board.number) return moveTrackerStatus(issueNumber, status, moving);
    const found = gh.boards.get(`${moving.tracker.board.owner}/${moving.tracker.board.number}`);
    if (found === undefined) return { moved: false as const, reason: "not on the board", notOnBoard: true };
    found.status = status;
    present(world.rows.get(900), "the board row numbered 900").boardStatus = status;
    return { moved: true as const };
  };
  const dependencies = (extra: Record<string, unknown> = {}) => ({ run, moveStatus, spawnGh: (argv: string[]) => {
    gh.spawned.push(argv);
    const repository = argv.includes("--repo") ? argv[argv.indexOf("--repo") + 1] : HOME_TRACKER.repo;
    const row = worldRow(world, 900, { labels: argv.flatMap((a, i) => (argv[i - 1] === "--label" ? [a] : [])), body: "## Region\n\nFiled-by: worker-4078\n" });
    filedIn.set(repository, row);
    world.rows.set(900, row);
    if (repository !== world.repo) world.foreignRows.set(`${repository}#900`, row);
    world.filing.rowMilestones.set(`${repository}#900`, argv[argv.indexOf("--milestone") + 1] ?? "");
    return `https://github.com/${repository}/issues/900`;
  }, loadLanesConfig: () => ({ lanes: [] }), ...extra,
    fetchLabels: (_number: number, labelsOf: RepositoryScope = {}) => ({ number: 900, title: "t", state: "OPEN" as const, labels: labelsIn(labelsOf.repo ?? HOME_TRACKER.repo) }),
    ensureLabels: (labels: string[], ensuring: RepositoryScope = {}) => {
      const repository = ensuring.repo ?? HOME_TRACKER.repo;
      if (repository === HOME_TRACKER.repo) { for (const label of labels) gh.ensured.push(`${repository}:${label}`); return; }
      ensureLabelsOn(labels, { run, repo: repository });
    },
    milestones: ({ repo }: RepositoryOnly) => { gh.milestoneReads.push(`repos/${repo}/milestones`); return ["CI reset"]; } });
  return { gh, deps: dependencies, labelsIn };
}
const filing = (body: string, ...more: string[]) => ["--title", "a row", "--body", body, "--session=worker-4078", ...more];

test("#4078 ACCEPTANCE: an ORG row (a Region of only agent-org paths) is filed in the agent-org tracker -- `gh issue create`, the label writes and the "
  + "read-back all name a11ign/agent-org, and the URL printed is that repository's", () => {
  const outcome = fileRow({ argv: filing(ORG_ROW, ...OUT_OF_RELEASE_FLAGS), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 0, outcome.err);
  assert.equal(outcome.gh.spawned.length, 1);
  const argv = outcome.gh.spawned[0];
  assert.equal(argv[argv.indexOf("--repo") + 1], ORG_TRACKER.repo, "gh is told the repository, or it files where the checkout's remote points");
  assert.ok(argv.every((a) => !a.startsWith("--tracker")), "our own flag never reaches gh");
  assert.match(outcome.out, /^https:\/\/github\.com\/a11ign\/agent-org\/issues\/900\n$/);
  assert.deepEqual(outcome.gh.edits.map((edit) => edit.repo), [ORG_TRACKER.repo]);
  const everyRepositoryNamed = outcome.gh.reposNamedByWrites;
  assert.ok(everyRepositoryNamed.length > 0 && everyRepositoryNamed.every((repository) => repository === ORG_TRACKER.repo), `repositories named: ${everyRepositoryNamed}`);
});

test("#4078 ACCEPTANCE: a PRODUCT row (one entry under a product releasable path, the others agent-org's) is filed in the product tracker, "
  + "and gh is not told a repository -- the home tracker runs as it always did", () => {
  const outcome = fileRow({ argv: filing(rowBody("agent-org:src/row-file/row-file.ts\npackages/cli/src/index.ts"), ...CI_RESET), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 0, outcome.err);
  assert.ok(!outcome.gh.spawned[0].includes("--repo"));
  assert.match(outcome.out, /a11ign\/a11ign\/issues\/900/);
  assert.deepEqual(outcome.gh.boards.keys().toArray(), ["a11ign/1"]);
});

test("#4078 ACCEPTANCE: the row is added to THAT tracker's board -- `gh project item-add <number> --owner <owner>` from the tracker entry -- "
  + "and the Status move and the read-back use the same board, never the home one", () => {
  const outcome = fileRow({ argv: filing(ORG_ROW, ...OUT_OF_RELEASE_FLAGS, "--ready"), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 0, outcome.err);
  assert.deepEqual(outcome.gh.itemAdds, [{ number: 7, owner: "a11ign" }]);
  assert.deepEqual(outcome.gh.statusMoves, [7]);
  assert.deepEqual(outcome.gh.boards.entries().toArray(), [["a11ign/7", { repo: "a11ign/agent-org", status: "Ready" }]], "on board 7 only, in Ready");
});

test("#4078 ACCEPTANCE: a read-back of the OTHER board does not satisfy it -- an item-add that landed on board 1 leaves the filing UNCONFIRMED (exit 2)", () => {
  const outcome = fileRow({ argv: filing(ORG_ROW, ...OUT_OF_RELEASE_FLAGS), declaration: TWO_TRACKERS, github: fakeGitHub({ itemAddLandsOn: { owner: "a11ign", number: 1 } }),
    extra: { moveStatus: () => ({ moved: true }), fetchBoardStatus: () => null } });
  assert.equal(outcome.code, 2);
  assert.match(outcome.err, /missing: Project 7 membership/, "it names the board it asked, not the one the item is on");
});

test("#4078 ACCEPTANCE: the labels the filing writes (out-of-release, backlog/ready, lane:*) are ensured on the TARGET repository, and not on the first", () => {
  const outcome = fileRow({ argv: filing(ORG_ROW, ...OUT_OF_RELEASE_FLAGS), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 0, outcome.err);
  assert.deepEqual(outcome.gh.ensured, ["a11ign/agent-org:out-of-release", "a11ign/agent-org:backlog", "a11ign/agent-org:lane:any"],
    "out-of-release first: `gh issue create` refuses a label its repository does not have");
  assert.deepEqual(outcome.labelsIn(ORG_TRACKER.repo), ["out-of-release", "backlog", "lane:any"]);
  assert.deepEqual(outcome.labelsIn(HOME_TRACKER.repo), []);
});

test("#4078 ACCEPTANCE (milestone: SKIPPED for an org row): `--label out-of-release` IS the release -- no milestone is read, none is passed to gh, "
  + "and none is expected back", () => {
  const outcome = fileRow({ argv: filing(ORG_ROW, ...OUT_OF_RELEASE_FLAGS), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 0, outcome.err);
  assert.deepEqual(outcome.gh.milestoneReads, []);
  assert.ok(!outcome.gh.spawned[0].includes("--milestone"), "the home tracker would add `--milestone \"Out of release\"`, which agent-org does not have");
});

test("#4078 ACCEPTANCE (milestone: READ for a product row): a product row declaring no release reads the HOME repository's milestones for the refusal", () => {
  const outcome = fileRow({ argv: filing(PRODUCT_ROW), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 1);
  assert.deepEqual(outcome.gh.milestoneReads, ["repos/a11ign/a11ign/milestones"]);
  assert.deepEqual(outcome.gh.spawned, [], "refused before anything is filed");
});

test("#4078: an org row that declares no release is refused with the label-only message, reading nothing", () => {
  const outcome = fileRow({ argv: filing(ORG_ROW), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 1);
  assert.match(outcome.err, /a11ign\/agent-org has no release milestone: .*--label out-of-release/);
  assert.deepEqual([outcome.gh.milestoneReads, outcome.gh.spawned], [[], []]);
});

test("#4078 ACCEPTANCE: `--tracker=<key>` overrides the function, both ways, and the empty key names the home tracker", () => {
  const toOrg = fileRow({ argv: filing(PRODUCT_ROW, "--tracker=agent-org", ...OUT_OF_RELEASE_FLAGS), declaration: TWO_TRACKERS });
  assert.equal(toOrg.code, 0, toOrg.err);
  assert.match(toOrg.out, /a11ign\/agent-org\/issues\/900/);
  assert.equal(toOrg.err.includes("could not be read"), false, "an explicit key has not read the Region and says nothing about it");
  const toHome = fileRow({ argv: filing(ORG_ROW, "--tracker=", ...CI_RESET), declaration: TWO_TRACKERS });
  assert.equal(toHome.code, 0, toHome.err);
  assert.match(toHome.out, /a11ign\/a11ign\/issues\/900/);
  assert.deepEqual(toHome.gh.boards.keys().toArray(), ["a11ign/1"]);
});

test("#4078 ACCEPTANCE: an unknown `--tracker=` is refused, naming the declared keys, with NOTHING filed or written", () => {
  const outcome = fileRow({ argv: filing(ORG_ROW, "--tracker=typo", ...OUT_OF_RELEASE_FLAGS), declaration: TWO_TRACKERS });
  assert.equal(outcome.code, 1);
  assert.match(outcome.err, /`--tracker=typo` names no declared tracker\. Declared keys: "" \(a11ign\/a11ign\), "agent-org" \(a11ign\/agent-org\)/);
  assert.deepEqual([outcome.gh.spawned, outcome.gh.calls], [[], []]);
});

test("#4078 ACCEPTANCE: a Region that could not be read goes to the org tracker AND says so in ONE line -- and says nothing with one tracker, where there was no choice", () => {
  const unreadable = "## Region\n\nits deliverable is not a commit\n\n## Acceptance\n\n```\nnode --test src/x.test.mjs\n```\n\n"
    + "## Open-check\n\n```\ngh issue view 735 --json state\n```\n";
  const two = fileRow({ argv: filing(unreadable, ...OUT_OF_RELEASE_FLAGS), declaration: TWO_TRACKERS });
  assert.equal(two.code, 0, two.err);
  assert.match(two.out, /a11ign\/agent-org\/issues\/900/);
  const lines = two.err.split("\n").filter((line) => /Region could not be read/.test(line));
  assert.equal(lines.length, 1, two.err);
  assert.match(lines[0], /went to the org tracker, a11ign\/agent-org/);
  const one = fileRow({ argv: filing(unreadable, ...CI_RESET), declaration: ONE_TRACKER });
  assert.equal(one.code, 0, one.err);
  assert.equal(/Region could not be read/.test(one.err), false);
});

test("#4078 ACCEPTANCE: with ONE declared tracker every Region files exactly as before -- the home repository, board 1, no `--repo`, a milestone read", () => {
  for (const region of ["agent-org:src/row-file/row-tracker.ts", "packages/cli/src/index.ts"]) assertFilesToHomeBoard(region);
});

test("#4078: `unverifiedFilingFields` names the board the filing asked, and the home board when none is said", () => {
  const after = { labels: ["backlog"], body: null, boardStatus: null, milestone: null };
  const expected = { session: null, label: "backlog", status: "Backlog", laneLabels: [], milestone: null };
  assert.deepEqual(unverifiedFilingFields(after, { ...expected, projectNumber: 7 }), ["Project 7 membership"]);
  assert.deepEqual(unverifiedFilingFields(after, expected), [`Project ${PROJECT_NUMBER} membership`]);
});

/** An epic is never claimable (no Region, Acceptance or Open-check), so the claimability refusal can never let it board. */
const EPIC_BODY = "A tracking row: children carry the Region and the Acceptance.\n";

test("#4456 ACCEPTANCE: `--board=` on an `epic` with no Region/Acceptance/Open-check boards it at Backlog -- item-add, Status Backlog, `epic` + lane as its only state label, and NO `backlog` and NO `ready`", () => {
  const { row, deps } = fakeRow({ labels: ["epic", "out-of-release"], body: EPIC_BODY });
  const outcome = board(["--board=3329", "--lane=any"], deps);
  assert.equal(outcome.code, 0, outcome.err);
  assert.deepEqual(row.writes, ["item-add", "status:Backlog", "labels"]);
  assert.equal(row.status, "Backlog");
  assert.deepEqual(row.labels, ["epic", "out-of-release", "lane:any"]);
  assert.ok(!row.labels.includes("backlog"), "`epic` REPLACES `backlog` (#3942): the board check reads both as disagreeing");
  assert.ok(!row.labels.includes("ready"), "an epic is never claimable, so never `ready`");
  assert.match(outcome.out, /#3329 boarded: .*Status "Backlog", `epic` \+ `lane:any`/);
});

const REFUSED_EPICS: [string, Parameters<typeof fakeRow>[0]][] = [
  ["a CLOSED epic", { labels: ["epic"], state: "CLOSED", body: EPIC_BODY }],
  ["a CLAIMED epic", { labels: ["epic", CLAIM_LABEL], body: EPIC_BODY }],
];
for (const [name, options] of REFUSED_EPICS) {
  test(`#4456: ${name} is still refused -- the exemption is the body check only`, () => {
    const { row, outcome } = runBoardOn(options);
    assert.equal(outcome.code, 1);
    assert.deepEqual(row.writes, []);
  });
}

test("#4456: the same body WITHOUT the `epic` label is still refused -- the exemption belongs to the label", () => {
  const { row, deps } = fakeRow({ labels: ["regression", "out-of-release"], body: EPIC_BODY });
  const outcome = board(["--board=3329", "--lane=any"], deps);
  assert.equal(outcome.code, 1);
  assert.deepEqual(row.writes, []);
  assert.match(outcome.err, /missing Region, Acceptance, Open-check/);
});
