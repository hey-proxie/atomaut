// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh`, `herdr`, `git` and `row-claim` call here is an injected seam (the claim's `exec`, the pane's `run`); nothing imported reaches them
/**
 * The project is the overlap rule's recorded one with no `engineer.md`, which `wake-spawn-worktree.test.ts` adds for its own spawns. A spawn with the brief absent is refused
 * before the claim, since a pane started then is sent to a path that is not there and sits idle on it.
 */
import { test, after } from "node:test";
import type { BriefBody } from "./wake-spawn-brief-absent.types.ts";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "wake-spawn-brief-absent-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { deliver, HOST_REPOS } = await import("../../wake/fyi-queue.ts");
const { spawnClaimer } = await import("../../wake/release-line-and-seats.ts");
const { whyNoBrief } = await import("../../wake/pull-request-spawn-orders.ts");
const { roleBriefPath } = await import("../../project/project-roles.ts");
const { startedPanes } = await import("../started-programs/started-pane.ts");
/** The row the tier check reads: an ordinary one, so the claim never reaches the real `gh` for its labels (`readRowForTier`'s default). */
const ORDINARY_ROW = () => ({ labels: [], body: "", title: "" });

const BRIEF = roleBriefPath("engineer.md").absolute;
const ROW = 869;
const ROLE = "worker-4";
const ROW_DIR = `${HOST_REPOS}/wt-${ROW}`;
const ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: `engineers/ready-row-unclaimed/${ROW}`,
  title: "A spawn whose engineer brief is absent is refused",
  prompt: `Ready row #${ROW} is unclaimed. Claim it with \`--session=<you>\`. <launch-directory>`,
};

test("the brief the pane is sent to is at its absolute path under the home project, and the fixture has none (the test's own premise)", () => {
  assert.equal(BRIEF, join(PROJECT, ".agent-org/roles/engineer.md"));
  assert.equal(whyNoBrief(), `the engineer brief is not at ${BRIEF}`);
});

function assertRefusedWithoutBrief(refused: ReturnType<typeof spawn>) {
  assert.deepEqual(refused.got.sent, [], JSON.stringify(refused.got));
  assert.match(refused.got.refused.join("\n"), new RegExp(`no spawn: the engineer brief is not at ${RegExp.escape(BRIEF)}`));
  assert.deepEqual(refused.said("row-claim claim"), [], "refused BEFORE the claim: no row is claimed");
  assert.deepEqual(refused.said("workspace create"), [], "and no pane is opened");
  assert.deepEqual(refused.events, [], "nothing at all was run: no `git`, no `row-claim`, no `herdr`");
}

function assertSpawnedWithBrief() {
  const spawned = spawn();
  assert.deepEqual(spawned.got.sent, [`${ROLE} <- ${ORDER.causeKey} (STARTED sonnet/high)`], JSON.stringify(spawned.got));
  assert.equal(spawned.said("row-claim claim").length, 1, "the file present, the row is claimed");
  assert.equal(spawned.said("workspace create").length, 1, "and one pane is opened");
  assert.equal(whyNoBrief(), null);
}

function spawn() {
  const host = fakeHost();
  const herdr = fakeHerdr(host.events);
  const got = deliver([ORDER], { agents: [], roster: [ROLE] }, { run: herdr.run, claimer: spawnClaimer({ exec: host.exec, exists: host.exists, readRow: ORDINARY_ROW }),
    registerSpawn: () => {}, record: () => {} });
  const said = (needle: string) => host.events.filter((event) => event.includes(needle));
  return { got, events: host.events, said };
}

function withBriefFile(body: BriefBody) {
  try {
    writeFileSync(BRIEF, "# engineer brief (a fixture's one line)\n");
    body();
  } finally {
    rmSync(BRIEF, { force: true });
  }
}

function withEntryAtBrief(entry: BriefBody, body: BriefBody) {
  try {
    entry();
    body();
  } finally {
    rmSync(BRIEF, { recursive: true, force: true });
  }
}

/**
 * A recording herdr that answers `workspace create` as the live org does.
 *
 * @param events the event log every call is appended to
 */
function fakeHerdr(events: string[]) {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments);
    events.push(`herdr ${commandArguments.join(" ")}`);
    const answered = pane(commandArguments);
    if (answered !== null) return answered;
    if (commandArguments.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  return { calls, run };
}

/** A recording host: `row-claim claim` lands the row, `git` answers, and `fs` holds what exists (the row's worktree after a claim). */
function fakeHost() {
  const events: string[] = [];
  const fs = new Set<string>();
  const exec = (command: string, commandArguments: string[]) => {
    if (command === "git") {
      return answerGit(commandArguments, events, fs);
    }
    events.push(`row-claim ${commandArguments[1]} ${commandArguments.slice(2).join(" ")}`);
    if (commandArguments[1] === "claim") fs.add(ROW_DIR);
    return { status: 0, output: commandArguments[1] === "claim" ? `STARTED -- #${ROW} is now in-progress\n` : `DECLINED -- #${ROW} is unclaimed again\n` };
  };
  return { events, exec, exists: (path: string) => fs.has(path) };
}

function answerGit(commandArguments: string[], events: string[], fs: Set<string>) {
  events.push(`git ${commandArguments.join(" ")}`);
  if (commandArguments[0] === "worktree") fs.add(commandArguments[3]);
  return { status: commandArguments[0] === "symbolic-ref" ? 1 : 0, output: "" };
}

test("an absent brief refuses the spawn naming the path, claims no row and opens no pane; the same spawn with the file present opens one (POSITIVE CONTROL)", () => {
  assertRefusedWithoutBrief(spawn());
  withBriefFile(assertSpawnedWithBrief);
});

test("`whyNoBrief` asks the seam it is handed, naming the path it was asked about", () => {
  assert.equal(whyNoBrief(() => true), null, "POSITIVE CONTROL: a file that exists is no refusal");
  assert.equal(whyNoBrief((path) => path !== BRIEF), `the engineer brief is not at ${BRIEF}`);
  const asked: string[] = [];
  whyNoBrief((path) => { asked.push(path); return true; });
  assert.deepEqual(asked, [BRIEF], "one read, of the brief's absolute path and nothing relative to a worktree");
});

test("a DIRECTORY at the brief's path is no brief: the default seam asks for a file, as `whyNoHost` does", () => {
  withEntryAtBrief(() => mkdirSync(BRIEF), () => assert.equal(whyNoBrief(), `the engineer brief is not at ${BRIEF}`));
  withEntryAtBrief(() => writeFileSync(BRIEF, "# a file\n"), () => assert.equal(whyNoBrief(), null, "POSITIVE CONTROL: a file at the same path is a brief"));
});

/**
 * What `wake.ts` must still do, read from a copy of its text; the problems found, none when it holds.
 *
 * @param source the text of `wake.ts`
 */
function spawnProblems(source: string): string[] {
  const problems: string[] = [];
  const worker = source.slice(source.indexOf("function spawnWorker("));
  const check = worker.indexOf("whyNoBrief(isFile)");
  const claim = worker.indexOf("claimer?.claim(");
  const refusal = /whyNoBrief\(isFile\);\s*if \(unbriefed !== null\) return \{ refusal: `no spawn: \$\{unbriefed\}` \}/;
  if (check === -1 || !refusal.test(worker)) problems.push("spawnWorker no longer refuses a spawn whose engineer brief is absent");
  else if (claim === -1 || check > claim) problems.push("the brief check is no longer before the claim");
  if (!/the engineer brief is not at \$\{brief\}/.test(source)) problems.push("the refusal no longer names the brief's absolute path");
  return problems;
}

test("MUTATION: a wake.ts that drops the check, or runs it after the claim, is named by its own problem", () => {
  const source = moduleSource("wake.ts");
  assert.deepEqual(spawnProblems(source), [], "the real text holds");
  const dropped = source.replace(/  const unbriefed = whyNoBrief\(isFile\);\n  if \(unbriefed !== null\) return \{ refusal: `no spawn: \$\{unbriefed\}` \};\n/, "");
  assert.ok(dropped !== source, "the mutation applied");
  assert.deepEqual(spawnProblems(dropped), ["spawnWorker no longer refuses a spawn whose engineer brief is absent"]);
  const late = source.replace(/(  const unbriefed = whyNoBrief\(isFile\);\n  if \(unbriefed !== null\) return \{ refusal: `no spawn: \$\{unbriefed\}` \};\n)(  const claimed = claimer\?\.claim\(order, role\.role, environment\);\n)/, "$2$1");
  assert.ok(late !== source, "the mutation applied");
  assert.deepEqual(spawnProblems(late), ["the brief check is no longer before the claim"]);
});
