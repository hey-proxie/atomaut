/**
 * The offline walkthrough of HEY-642: from made-up review send-backs, through the real evaluation runner and its sandbox, to a proposal folder, which `publish` then refuses. Everything is made in
 * a temporary folder: a stand-in atomaut checkout, a small target repository, the cases and the board's files. The builder is a shell script that passes a case only when its brief holds the
 * added rule, so no model is asked and nothing here measures atomaut. Every line it prints says `[simulated]`.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { messageOf } from "../../src/lib/attempt.ts";
import { casesDirectory } from "../../src/ticket-eval/capture/capture.ts";
import { runCommand } from "../../src/ticket-eval/run/command.ts";
import { removeTree } from "../../src/ticket-eval/run/leftovers.ts";
import type { RunHost } from "../../src/ticket-eval/run/run.types.ts";
import { git } from "../../src/ticket-eval/run/task-tree.ts";
import { wallRefusal } from "../../src/ticket-eval/run/wall.ts";
import { improveAnswer } from "../../src/ticket-mode/improvements/command.ts";
import { evaluatedIn, evaluationWords } from "../../src/ticket-mode/improvements/evaluator.ts";
import type { Evaluator } from "../../src/ticket-mode/improvements/evaluator.types.ts";
import { propose } from "../../src/ticket-mode/improvements/propose.ts";
import { publish } from "../../src/ticket-mode/improvements/publish/publish.ts";
import type { PublishDependencies } from "../../src/ticket-mode/improvements/publish/publish.types.ts";
import type { Board } from "../../src/ticket-mode/improvements/sources.types.ts";
import { appendSendBack } from "../../src/ticket-mode/paperwork/send-backs.ts";
import type { Made, Target, Walk, World, Write } from "./improvement-walkthrough-program.types.ts";

const RULE = "Check each criterion by running something, and write down what it showed.";
const BRIEF_PATH = "src/ticket-mode/worker-files/work-brief.ts";
const OLD_STEP = "3. Check your diff against what was asked, and finish any it misses.";
const BRIEF = `export const brief = (key: string): string => \`# \${key}\n${OLD_STEP}\n\`;\n`;
const ARM = `import { readFileSync, writeFileSync } from "node:fs";
import { brief } from "../../ticket-mode/worker-files/work-brief.ts";
const { ticket, place } = JSON.parse(readFileSync(process.argv[2], "utf8"));
writeFileSync(place.ticketDir + "/brief.md", brief(ticket.key));
`;
const FIXED = "export const sum = (a, b) => a + b;";
const HIDDEN_TEST = ['import assert from "node:assert";', 'import { test } from "node:test";', 'import { sum } from "./sum.mjs";', 'test("sum adds", () => assert.equal(sum(1, 2), 3));'];
const TESTS_DIFF = ["diff --git a/sum.test.mjs b/sum.test.mjs", "new file mode 100644", "--- /dev/null", "+++ b/sum.test.mjs", `@@ -0,0 +1,${HIDDEN_TEST.length} @@`, ...HIDDEN_TEST.map((line) => `+${line}`), ""].join("\n");
/** The patch a person would write: the rule, added to step 3 of the brief. */
const PATCH = [`--- a/${BRIEF_PATH}`, `+++ b/${BRIEF_PATH}`, "@@ -1,3 +1,3 @@", " export const brief = (key: string): string => `# ${key}", `-${OLD_STEP}`, `+${OLD_STEP} ${RULE}`, " `;", ""].join("\n");
/** The fake builder: it solves a case only when its brief holds the rule. */
const BUILDER = `if grep -q "${RULE}" "$EVAL_TICKET_DIR/brief.md"; then echo '${FIXED}' > "$EVAL_TREE/sum.mjs"; fi`;
/** The tickets whose reviews sent them back for the same reason. */
const EVIDENCE = ["T-1", "T-2", "T-3"];
const DAY_MS = 86_400_000;

/** Walks the whole chain over `cases` made-up holdout cases, printing through `write`, and removes what it made. THROWS where this host can make no sandbox. */
export async function walkthrough({ cases, write }: Walk): Promise<void> {
  const noSandbox = wallRefusal();
  if (noSandbox !== null) throw new Error(noSandbox);
  const root = mkdtempSync(join(tmpdir(), "improvement-walkthrough-"));
  const say: Write = (text) => write(`${text.trimEnd().replaceAll(/^/gm, "[simulated] ")}\n`);
  await walkAndRemove({ root, cases, say });
}

async function walkAndRemove(made: Made): Promise<void> {
  try {
    await walk(made);
  } finally {
    removeTree(made.root);
  }
}

async function walk({ root, cases, say }: Made): Promise<void> {
  const world: World = { root, cases, say, board: boardWithSendBacks(root), source: standInAtomaut(join(root, "atomaut")) };
  writeCases(world, targetRepository(join(root, "widgets")));
  say("1. The repeated problems (`atomaut improve rank`), from made-up review send-backs:");
  say(await improveAnswer(["rank"], () => world.board));
  say(`2. One rule tried on the first of them, on ${cases} holdout cases (\`atomaut improve propose\`):`);
  const answer = await proposed(world);
  say(answer);
  say("3. Publishing it (`atomaut improve publish`), with drafts switched on in this made-up host file:");
  say(await refusedPublication(answer, world));
}

/** A board under `root` whose files show `acceptance` sent back on three tickets. */
function boardWithSendBacks(root: string): Board {
  const stateDirectory = join(root, "state");
  const hostPath = join(root, "host.json");
  writeFileSync(hostPath, JSON.stringify({ tickets: { improvements: { enabled: true, draftPulls: true, maxUsd: 1 } } }));
  writeSendBacks(stateDirectory, Date.now() - DAY_MS);
  return { stateDir: stateDirectory, hostPath };
}

const pullOf = (ticket: string): string => `https://github.com/example/app/pull/${ticket.slice(2)}`;

function writeSendBacks(stateDirectory: string, at: number): void {
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  writeFileSync(join(stateDirectory, "tickets", "outcomes.jsonl"), EVIDENCE.map((ticket) => outcomeLine(ticket, at)).join(""));
  for (const ticket of EVIDENCE) appendSendBack(stateDirectory, { at, url: pullOf(ticket), head: "h", kind: "code", reason: "acceptance" });
}

const outcomeLine = (ticket: string, at: number): string => `${JSON.stringify({
  v: 1, run: `${ticket}@${at}`, ticket, at, model: "m", effort: "high", repos: ["app"], labels: [], prs: [pullOf(ticket)], rounds: [], final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {},
})}\n`;

function standInAtomaut(folder: string): string {
  commit(newRepository(folder), { [BRIEF_PATH]: BRIEF, "src/ticket-eval/run/arm-brief.ts": ARM, "package.json": '{ "type": "module" }\n' });
  return folder;
}

/** A repository made in `folder`, with nothing in it. */
function newRepository(folder: string): string {
  mkdirSync(folder, { recursive: true });
  git(["init", "--quiet", "--initial-branch=main", "."], folder);
  return folder;
}

/** Commits `files` to the repository in `folder`. */
function commit(folder: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) writeAt(join(folder, path), text);
  git(["add", "--all"], folder);
  git(["commit", "--quiet", "--message", "a commit"], folder);
}

/** Writes `text` to `path`, with the folders it is in. */
function writeAt(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

/** The target repository made in `folder`: a broken `sum`, which a trial is to fix and is judged by a test it is not given. */
function targetRepository(folder: string): Target {
  commit(newRepository(folder), { "package.json": JSON.stringify({ name: "widgets", scripts: { test: "node --test" } }), "sum.mjs": "export const sum = (a, b) => a - b;" });
  return { repository: folder, preWork: git(["rev-parse", "HEAD"], folder).trim() };
}

function writeCases({ board, cases }: World, target: Target): void {
  for (let at = 1; at <= cases; at += 1) writeCase(join(casesDirectory(board.stateDir), `H-${at}`), `H-${at}`, target);
}

/** Writes the holdout case `key` into `folder`, on `target`. */
function writeCase(folder: string, key: string, target: Target): void {
  writeAt(join(folder, "case.json"), JSON.stringify({ version: 1, ticket: key, split: "holdout", capturedAt: "2027-01-01T00:00:00Z", ticketSource: "as-started", incomplete: [] }));
  writeAt(join(folder, "builder", "builder.json"), JSON.stringify(builderFile(key, target)));
  writeAt(join(folder, "builder", "ticket.md"), `# ${key}: sum adds\n\nMake sum add.\n`);
  writeAt(join(folder, "held-out", "tests.diff"), TESTS_DIFF);
}

/** The `builder.json` of the case `key`, on `repository` at `preWork`. */
const builderFile = (key: string, { repository, preWork }: Target) => ({
  ticket: { key, title: "sum adds" }, acceptance: "sum adds", repository, preWorkCommit: preWork, environment: { platform: "linux", node: null, packageManager: "npm" },
  provider: null, model: null, modelIds: [], effort: null, budgets: { trialMinutes: 2, timeBudget: null }, check: { command: "node --test", from: "test" }, attachments: [],
});

/** Tries the patch on the first problem of `world`, simulated, and answers what `propose` says. */
async function proposed(world: World): Promise<string> {
  const { root, cases, board, source } = world;
  const patch = join(root, "rule.patch");
  writeFileSync(patch, PATCH);
  const plan = join(root, "plan.json");
  writeFileSync(plan, JSON.stringify({ version: 1, primaryMetric: "held-out-pass-rate", minimumImprovement: 0.1, minimumCases: cases, trialsPerCase: 1, maxMedianCostRise: 0.2 }));
  const ask = { fingerprint: "send-back:acceptance", patch, hypothesis: "Running a check for each criterion lowers acceptance misses.", days: 28, plan, repo: source, maxUsd: null };
  return propose(ask, { board, now: Date.now, toolRoot: source, evaluator: sandboxEvaluator(world) });
}

/** The real runner with the fake builder, over the host of `world`. */
function sandboxEvaluator(world: World): Evaluator {
  const host = hostOf(world);
  return {
    refusal: () => null,
    run: async (ask) => {
      const words = [...evaluationWords(ask), `--fake=${BUILDER}`];
      return evaluatedIn(ask.folder, await runCommand(words, () => Promise.resolve(host), world.say));
    },
  };
}

/** A host of this walk's own, under `root`, with live runs off and the state of `board`. The target repository of a case is named by its folder, and the arms come from `source`. */
function hostOf({ root, board, source }: World): RunHost {
  const temporary = join(root, "tmp");
  mkdirSync(temporary, { recursive: true });
  return {
    stateDir: board.stateDir, isLiveOn: () => false, tokenCap: 1_000_000, sourceOf: (repository) => repository, toolRoot: source, claude: "claude", model: "opus", effort: "high",
    env: { PATH: process.env.PATH, TMPDIR: temporary }, now: Date.now,
  };
}

/** Why `publish` refuses the proposal `answer` names, in `world`. */
async function refusedPublication(answer: string, world: World): Promise<string> {
  const id = answer.split("/").at(-1) as string;
  try {
    return await publish({ id, repo: world.source }, noCodeHost(world));
  } catch (error) {
    return `refused: ${messageOf(error)}`;
  }
}

const unreachable = (): never => {
  throw new Error("the walkthrough reaches no code host");
};

/** What `publish` runs with over `board` and `source`: a code host that fails the walk if it is ever reached. */
const noCodeHost = ({ board, source }: World): PublishDependencies =>
  ({ board, now: Date.now, toolRoot: source, environment: {}, codeHost: { repositoryOf: unreachable, pullsOf: unreachable, gh: unreachable }, accept: unreachable });
