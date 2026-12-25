// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the duplicate-title read, the read-back and the board writes run on the fake code host's rows (A11-160, step 7); the one `run` left answers only the claimed rows' by-label read, which is the blast radius's (another step)

/**
 * The refusal runs at the door, because the daily board read finds a copy only after it is claimable. A driver launched twice filed three rows twice, so a title an open row already carries is refused.
 * Test 9 does not assert that its run reaches the filing path, because `launchGate` refuses from a plain clone such as CI's checkout.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { appendFiledBy, titleFromArgv } from "../row-file/issue-body-and-region-checks.ts";
import { createIssue, promoteRow } from "../row-file/roadmap-and-milestone-checks.ts";
import { duplicateTitleRefusal } from "../row-file/title-kind-and-label-refusals.ts";
import { connectionOf, readsRowsByLabel } from "./rows-by-label-fixtures.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

/** The cases below read the project's own tracked `packages/` tree, so they skip where that tree is absent. */
const SKIP_NO_PACKAGES = trackedTopLevelDirectories().includes("packages") ? false
  : "the project checkout has no tracked packages/ tree: this reader is agent-org's own product tree and belongs to row 5 of this series";

const HERE = dirname(fileURLToPath(import.meta.url));
const SESSION = "product-manager";
const TITLE = "layout: the long-form rows land in one place";
/**
 * The second Region entry is a product path, so the row files in the project's own tracker; a Region with no product path would file in the org tracker.
 */
const BODY = "## Region\n\npackages/lab/src/packaging/foo.ts\npackages/cli/src/foo.ts\n\n"
  + "## Acceptance\n\n```\nnpx tsx --test x\n```\n\n"
  + "## Open-check\n\n```\ngh issue view 735 --json state\n```\n";
const RELEASE = ["--milestone", "CI reset"];
/** The duplicate-title read's own limit: the newest 200 open rows, since the read sends no search. */
const DUPLICATE_READ_LIMIT = 200;

type Row = { number: number; title: string; state: "OPEN" | "CLOSED" };

function assertVariantRefused(variant: string): void {
  const stub = tracker([{ number: 4222, title: TITLE, state: "OPEN" }]);
  const result = filing(file(variant), stub.deps);
  assert.equal(result.code, 1, JSON.stringify(variant));
  assert.equal(stub.creates(), 0, JSON.stringify(variant));
  assert.match(result.stderr, /an open row #4222 already has this title/, JSON.stringify(variant));
}

function assertUnreadableListRefuses(name: string, answer: Error | string): void {
  const stub = tracker([]);
  stub.world.filing.openRowsAnswer = answer;
  const result = filing(file(TITLE), stub.deps);
  assert.equal(result.code, 1, name);
  assert.equal(stub.creates(), 0, `${name}: nothing filed`);
  assert.match(result.stderr, /could not be read, so whether one already has the title/, name);
}

function assertSpellingIsRead(argv: string[]): void {
  assert.equal(titleFromArgv(argv), TITLE, JSON.stringify(argv));
  const stub = tracker([{ number: 4222, title: TITLE, state: "OPEN" }]);
  assert.match(String(duplicateTitleRefusal(argv, { repo: "a11ign/a11ign" } as never, stub.deps.run)), /#4222/, JSON.stringify(argv));
}

/**
 * The fake code host with `rows` open or closed in the tracker `a11ign/a11ign`, and `creates` counting the create calls. The list of newest open rows honours the open state, so the closed-row case proves the tool asked for open rows. The claimed rows are read by label through `run`, not from the code host, and an outage fails them too. The fake host has no network, so nothing here reaches a real tracker.
 * @param rows the tracker's rows, each open or closed
 * @param options the tracker's settings
 * @param options.outage when true, a read of the open rows fails
 */
function tracker(rows: Row[], { outage = false } = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = "a11ign/a11ign";
  for (const row of rows) world.rows.set(row.number, fakeRow(world, row.number, { title: row.title, state: row.state }));
  if (outage) world.filing.openRowsAnswer = Object.assign(new Error("HTTP 502: Bad gateway"), { status: 1 });
  substituteCodeHost(host);
  const calls: string[][] = [];
  let creates = 0;
  const run = (_cmd: string, args: string[]) => {
    calls.push(args);
    if (readsRowsByLabel(args) !== null) {
      if (outage) throw Object.assign(new Error("HTTP 502: Bad gateway"), { status: 1 });
      return connectionOf([]);
    }
    return "";
  };
  const spawnGh = (filed: string[]) => {
    creates += 1;
    const number = 4222 + creates;
    world.rows.set(number, fakeRow(world, number, { title: filed[filed.indexOf("--title") + 1], body: appendFiledBy(BODY, SESSION) }));
    world.filing.rowMilestones.set(`${world.repo}#${number}`, "CI reset");
    return `https://github.com/a11ign/a11ign/issues/${number}`;
  };
  const deps = {
    spawnGh, run, milestones: () => ["CI reset"], loadLanesConfig: () => ({ lanes: [] }), ensureLabels: () => {},
    fetchBoardStatus: () => "Backlog", fetchLabels: () => ({ number: 0, title: "", labels: ["backlog", "lane:any"] }),
    moveStatus: () => ({ moved: true as const }),
  };
  return { deps, world, calls, creates: () => creates, listCalls: () => world.calls.filter((call) => call.startsWith("newestOpenRowsText ")) };
}

const file = (title: string, extra: string[] = []) => ["--title", title, "--body", BODY, `--session=${SESSION}`, ...RELEASE, ...extra];

/**
 * Runs `createIssue`, capturing what it wrote to stderr.
 * @param argv the arguments the filing runs with
 * @param deps the collaborators `createIssue` is given
 */
function filing(argv: string[], deps: Parameters<typeof createIssue>[1]) {
  return capturingStderr(() => createIssue(argv, deps));
}

function capturingStderr(run: () => number): { code: number; stderr: string } {
  const capture = captureStderr();
  try {
    return { code: run(), stderr: capture.text() };
  } finally {
    capture.restore();
  }
}

function captureStderr(): { text: () => string; restore: () => void } {
  let stderr = "";
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string) => { stderr += chunk; return true; }) as typeof process.stderr.write;
  return { text: () => stderr, restore: () => { process.stderr.write = original; } };
}

test("1. THE LAYOUT CASE: the same title filed twice while the first is open is refused on the second run, naming the first row, with zero creates after", { skip: SKIP_NO_PACKAGES }, () => {
  const stub = tracker([]);
  const first = filing(file(TITLE), stub.deps);
  assert.equal(first.code, 0, `the first filing goes through: ${first.stderr}`);
  assert.equal(stub.creates(), 1);
  const second = filing(file(TITLE), stub.deps);
  assert.equal(second.code, 1);
  assert.equal(stub.creates(), 1, "the refusal is reached BEFORE the create call: still one create");
  assert.match(second.stderr, /REFUSING to file -- an open row #4223 already has this title/);
  assert.match(second.stderr, /If this is a retry, #4223 is the row you filed/);
  assert.match(second.stderr, /change the title or pass `--allow-same-title`/);
  assert.match(second.stderr, /Nothing was filed/);
});

test("2. POSITIVE CONTROL: a title one word apart is NOT refused, and the tool did ask (one list call, in this tracker, open rows, limit 200, no search)", { skip: SKIP_NO_PACKAGES }, () => {
  const stub = tracker([{ number: 4222, title: TITLE, state: "OPEN" }]);
  const result = filing(file(`${TITLE} again`), stub.deps);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(stub.creates(), 1);
  assert.deepEqual(stub.listCalls(), [`newestOpenRowsText a11ign/a11ign ${DUPLICATE_READ_LIMIT}`], "ONE list per filing, in this tracker, of the newest open rows (the plugin sends no search: #5074, `filing-rows.test.ts`)");
});

test("3. a title equal to a CLOSED row's is not refused (a reopened-and-refiled row is legitimate)", { skip: SKIP_NO_PACKAGES }, () => {
  const stub = tracker([{ number: 4222, title: TITLE, state: "CLOSED" }]);
  const result = filing(file(TITLE), stub.deps);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(stub.creates(), 1);
});

test("4. a title differing only in case or surrounding space IS refused", { skip: SKIP_NO_PACKAGES }, () => {
  for (const variant of [TITLE.toUpperCase(), `  ${TITLE}  `, `${TITLE}\t`, TITLE.replace(/ /g, "  ")]) assertVariantRefused(variant);
});

test("5. a failed list read REFUSES rather than files, and says so (CANNOT_ASK, never \"no duplicate\")", { skip: SKIP_NO_PACKAGES }, () => {
  for (const [name, answer] of [
    ["an outage", new Error("HTTP 502")],
    ["output that is not JSON", "Bad gateway"],
    ["JSON that is not a list", "{}"],
  ] as const) assertUnreadableListRefuses(name, answer);
});

test("6. the title is read in every spelling gh takes, and a filing with no title has nothing to compare", () => {
  for (const argv of [["--title", TITLE], [`--title=${TITLE}`], ["-t", TITLE], [`-t=${TITLE}`], [`-t${TITLE}`], ["--title", "other", "--title", TITLE]]) assertSpellingIsRead(argv);
  const stub = tracker([{ number: 4222, title: TITLE, state: "OPEN" }]);
  assert.equal(titleFromArgv(["--web"]), null);
  assert.equal(duplicateTitleRefusal(["--web"], { repo: "a11ign/a11ign" } as never, stub.deps.run), null);
  assert.deepEqual(stub.listCalls(), [], "no title, no call");
});

test("7. `--allow-same-title` files the second row, asks nothing, and is not passed on to `gh issue create`", { skip: SKIP_NO_PACKAGES }, () => {
  const stub = tracker([{ number: 4222, title: TITLE, state: "OPEN" }]);
  let filedArgv: string[] = [];
  const spawnGh = (filed: string[]) => { filedArgv = filed; return stub.deps.spawnGh(filed); };
  const result = filing(file(TITLE, ["--allow-same-title"]), { ...stub.deps, spawnGh });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(stub.creates(), 1);
  assert.equal(stub.listCalls().length, 0, "the override skips the read");
  assert.ok(!filedArgv.includes("--allow-same-title"), `gh would refuse it as an unknown flag: ${filedArgv.join(" ")}`);
});

test("8. `--promote --allow-same-title` is refused, naming the flag, and nothing is read or written", () => {
  const calls: string[][] = [];
  const { code, stderr } = capturingStderr(() => promoteRow(["--promote=4294", "--allow-same-title"], { run: (_cmd: string, args: string[]) => { calls.push(args); return ""; } }));
  assert.equal(code, 1);
  assert.match(stderr, /REFUSING to promote[\s\S]*--allow-same-title/);
  assert.deepEqual(calls, [], "a refused promotion reads and writes nothing");
});

test("9. the flag is in the tool's known-flag list: the unknown-flag refusal does not fire on it, and still fires on a near miss", () => {
  const entry = join(HERE, "..", "row-file.ts");
  const run = (flag: string) => spawnSync(process.execPath, [entry, flag], { encoding: "utf8", env: process.env });
  const known = run("--allow-same-title");
  assert.doesNotMatch(known.stderr, /unknown flag/, "the flag is known");
  const typo = run("--allow-same-titl");
  assert.match(typo.stderr, /unknown flag --allow-same-titl/, "the control: the same guard still refuses a near miss");
});
