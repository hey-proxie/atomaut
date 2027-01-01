/**
 * HEY-678: the later review tried on past tickets. Each case is its ticket's tree with the merged work committed and reviewed, then one planted fault
 * committed as a "fix" (`faults.json`). The `full` arm reviews the whole diff, as a later review did; the `scoped` arm runs the hook, which tells it what
 * changed since the first review. A session is given the tree and the ticket's text, never the case's `held-out/` folder, and may only read.
 *
 * `node scripts/trials/review-trial/run-trial.ts --cases <dir> --plugin <dir> --out <dir> [--case <KEY>]... [--arm full|scoped]... [--runs <n>] [--jobs <n>]`
 * It calls the model. A run whose result is already in `--out` is not made again.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { sandboxGitEnvironment } from "../../../src/lib/git-environment.ts";
import { main as hook } from "../../../src/ticket-mode/hook.ts";
import { unitsOf } from "../../../src/ticket-mode/skill-cost/units.ts";
import type { Arm, BuilderFile, Fault, Git, Job, Options, Prepared, SessionAnswer } from "./run-trial.types.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPOSITORY = resolve(HERE, "../../..");
const SKILL = "atomaut:clean-code-review";
/** The model and effort the workers build with. */
const MODEL = ["--model", "sonnet", "--effort", "medium"];
const READING = ["Read", "Grep", "Glob", "Skill", ...["git diff", "git -C", "git log", "git show", "git status", "git grep", "grep", "rg", "cat", "ls", "sed -n", "wc", "head", "tail"].map((name) => `Bash(${name}:*)`)];
const SESSION_MS = 900_000;
const run = promisify(execFile);

const gitIn = (folder: string): Git => (...commandArguments: string[]): string =>
  execFileSync("git", ["-c", "user.name=trial", "-c", "user.email=trial@example.com", "-c", "core.hooksPath=/dev/null", ...commandArguments], { cwd: folder, encoding: "utf8", env: sandboxGitEnvironment() });

/** What the brief of a later review asked: the whole diff before, and what changed now. */
const ASKED: Record<Arm, string> = {
  full: `Before you push, review your whole diff: call the Skill tool with \`${SKILL}\` on \`git diff main...HEAD\` and anything uncommitted.`,
  scoped: `Before you push, run the skill again, to review what changed: call the Skill tool with \`${SKILL}\`.`,
};

/** The units of a session, its helpers included, from its `modelUsage`. */
const unitsIn = ({ modelUsage }: SessionAnswer): number => Math.round(Object.values(modelUsage).reduce((sum, used) => sum + unitsOf({
  input: used.inputTokens, cacheWrite5m: 0, cacheWrite1h: used.cacheCreationInputTokens, cacheRead: used.cacheReadInputTokens, output: used.outputTokens,
}), 0));

const resultFile = (options: Options, { fault, arm, nth }: Job): string => join(options.out, `${fault.ticket}-${arm}-${nth}.json`);

async function main(argv: readonly string[]): Promise<void> {
  const options = optionsOf(argv);
  mkdirSync(options.out, { recursive: true });
  const faults = JSON.parse(readFileSync(join(HERE, "faults.json"), "utf8")) as Fault[];
  const wanted = faults.filter(({ ticket }) => options.only.length === 0 || options.only.includes(ticket));
  const queue = wanted.flatMap((fault) => options.arms.flatMap((arm) => Array.from({ length: options.runs }, (_, at) => ({ fault, arm, nth: at + 1 }))));
  await Promise.all(Array.from({ length: options.jobs }, () => drain(options, queue)));
}

function optionsOf(argv: readonly string[]): Options {
  const { values } = parseArgs({
    args: [...argv],
    options: { cases: { type: "string" }, plugin: { type: "string" }, out: { type: "string" }, case: { type: "string", multiple: true }, arm: { type: "string", multiple: true }, runs: { type: "string" }, jobs: { type: "string" } },
  });
  const { cases, plugin, out } = values;
  if (cases === undefined || plugin === undefined || out === undefined) throw new Error("--cases, --plugin and --out are needed");
  const arms = (values.arm ?? ["full", "scoped"]) as Arm[];
  return { cases, plugin, out: resolve(out), only: values.case ?? [], arms, runs: Number(values.runs ?? 1), jobs: Number(values.jobs ?? process.env.ATOMAUT_BUDGET_JOBS ?? 4) };
}

/** Runs `queue` one job at a time with `options`; each worker of the pool takes the next. */
async function drain(options: Options, queue: Job[]): Promise<void> {
  const job = queue.shift();
  if (job === undefined) return;
  await attempt(options, job);
  await drain(options, queue);
}

/** Makes `job` with `options`; a failure is printed, so the pool goes on. */
async function attempt(options: Options, job: Job): Promise<void> {
  try {
    await make(options, job);
  } catch (error) {
    process.stdout.write(`${job.fault.ticket} ${job.arm}: failed (${String(error).slice(0, 300)})\n`);
  }
}

async function make(options: Options, job: Job): Promise<void> {
  const file = resultFile(options, job);
  if (existsSync(file)) return;
  const answer = await session(options, job);
  const units = unitsIn(answer);
  writeFileSync(file, `${JSON.stringify({ ticket: job.fault.ticket, arm: job.arm, nth: job.nth, units, turns: answer.num_turns, result: answer.result }, null, 2)}\n`);
  process.stdout.write(`${job.fault.ticket} ${job.arm} ${job.nth}: ${units} units, ${answer.num_turns} turns\n`);
}

async function session(options: Options, job: Job): Promise<SessionAnswer> {
  const { tree, ticketFolder, root } = prepare(options, job);
  const settings = ticketFolder === null ? [] : ["--settings", settingsOf(ticketFolder)];
  const flags = ["-p", promptOf(options, job), ...MODEL, "--plugin-dir", options.plugin, "--setting-sources", "project", ...settings, "--strict-mcp-config",
    "--allowedTools", ...READING, "--disallowedTools", "Edit", "Write", "NotebookEdit", "--output-format", "json"];
  const child = run("claude", flags, { cwd: tree, timeout: SESSION_MS, maxBuffer: 64 * 1024 * 1024 });
  child.child.stdin?.end();
  const { stdout } = await child;
  writeFileSync(join(root, "answer.json"), stdout);
  return JSON.parse(stdout) as SessionAnswer;
}

function prepare(options: Options, job: Job): Prepared {
  const { fault, arm, nth } = job;
  const root = join(options.out, "work", `${fault.ticket}-${arm}-${nth}`);
  rmSync(root, { recursive: true, force: true });
  const tree = buildTree(options.cases, fault.ticket, root);
  const ticketFolder = arm === "scoped" ? reviewedRun(root, fault.ticket, tree) : null;
  plant(tree, fault);
  return { root, tree, ticketFolder };
}

function promptOf(options: Options, { fault, arm }: Job): string {
  const ticket = readFileSync(join(options.cases, fault.ticket, "builder", "ticket.md"), "utf8");
  return `You built the ticket below on the branch \`work\` of this repository, committed it, and reviewed it. Since then you have committed a fix.

${ASKED[arm]}

Do not change any file and do not run tests: you can only read here. Where the skill says to fix a finding, report it instead. End your answer with a section "## Findings": one line for each fault in behaviour you found, naming the file and what it does wrong, or "none".

<ticket>
${ticket}
</ticket>`;
}

/** The settings that give the scoped arm the gate's hook, as a worker's settings do, for the run folder `ticketFolder`. */
function settingsOf(ticketFolder: string): string {
  const command = `"${process.execPath}" "${join(REPOSITORY, "src/commands/ticket-mode/hook-cli.ts")}" pre-tool-use "${ticketFolder}"`;
  return JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Skill", hooks: [{ type: "command", command }] }] } });
}

/** The tree of the case `ticket` of `cases` in `root`: `main` at the pre-work commit, `work` holding the merged work, and no remote. */
function buildTree(cases: string, ticket: string, root: string): string {
  const { preWorkCommit } = JSON.parse(readFileSync(join(cases, ticket, "builder", "builder.json"), "utf8")) as BuilderFile;
  const tree = join(root, "trees", ticket, "atomaut");
  mkdirSync(tree, { recursive: true });
  const git = gitIn(tree);
  checkOutBase(git, preWorkCommit);
  commitWork(git, resolve(cases, ticket, "held-out", "merged.diff"));
  return tree;
}

function checkOutBase(git: Git, commit: string): void {
  git("init", "--quiet", "--initial-branch=main");
  git("fetch", "--quiet", "--depth=1", `file://${REPOSITORY}`, commit);
  git("reset", "--quiet", "--hard", "FETCH_HEAD");
  git("update-ref", "refs/remotes/origin/main", "main");
}

function commitWork(git: Git, diff: string): void {
  git("checkout", "--quiet", "-b", "work");
  git("apply", "--index", "--whitespace=nowarn", diff);
  git("commit", "--quiet", "--message", "feat: the ticket's work");
}

/** A run folder of `ticket` under `root` whose gate has seen `tree` as it is now, so its next review call is told what changed since. */
function reviewedRun(root: string, ticket: string, tree: string): string {
  const folder = join(root, "tickets", ticket);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "pr-review.json"), `${JSON.stringify(SKILL)}\n`);
  writeFileSync(join(folder, "search-roots.json"), JSON.stringify({ worktreeRoot: join(root, "trees") }));
  hook(JSON.stringify({ tool_name: "Skill", tool_input: { skill: SKILL }, cwd: tree }), ["pre-tool-use", folder]);
  if (!readFileSync(join(folder, "pr-review-log"), "utf8").startsWith("review {")) throw new Error(`${ticket}: the gate recorded no content`);
  return folder;
}

function plant(tree: string, fault: Fault): void {
  const path = join(tree, fault.path);
  const text = readFileSync(path, "utf8");
  if (text.split(fault.old).length !== 2) throw new Error(`${fault.ticket}: the fault's text is not found exactly once in ${fault.path}`);
  writeFileSync(path, text.replace(fault.old, () => fault.new));
  gitIn(tree)("commit", "--quiet", "--all", "--message", "fix: answer the review");
}

if (import.meta.main) await main(process.argv.slice(2));
