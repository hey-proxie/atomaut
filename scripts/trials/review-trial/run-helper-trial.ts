/**
 * HEY-678: the helper that reads a diff, tried on past tickets. Each case is its ticket's tree with the merged work applied and one planted change of behaviour
 * the ticket did not mean (`helper-faults.json`), not committed, as the worker's step 2 finds it. The `today` arm asks for the helper in the words the brief
 * has, the `diff-first` arm in words that hand it the diff as a file and have it read that first. The session only starts the helper and repeats what it found, and the helper's tokens and reads
 * come from its own transcript.
 *
 * `node scripts/trials/review-trial/run-helper-trial.ts --cases <dir> --out <dir> [--case <KEY>]... [--arm today|diff-first]... [--runs <n>] [--jobs <n>]`
 * It calls the model. A run whose result is already in `--out` is not made again.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { unitsOf } from "../../../src/ticket-mode/skill-cost/units.ts";
import type { HelperAnswer, HelperArm, HelperFault, HelperJob, HelperOptions, HelperPrepared, HelperSession, HelperSpend, SpendFigure, TranscriptLine } from "./run-helper-trial.types.ts";
import type { BuilderFile } from "./run-trial.types.ts";
import { checkOutBase, gitIn, replaceOnce, unitsIn } from "./trial-tree.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The model and effort the workers build with; a helper inherits them. */
const MODEL = ["--model", "sonnet", "--effort", "medium"];
const ALLOWED = ["Agent", "Task", "Read", "Grep", "Glob", ...["git diff", "git -C", "git log", "git show", "git status", "git grep", "git ls-files", "grep", "rg", "cat", "ls", "sed -n", "wc", "head", "tail"].map((name) => `Bash(${name}:*)`)];
const SESSION_MS = 1_800_000;
const run = promisify(execFile);

/** The words tried in place of the brief's. The first run found fewer faults with them, so the brief does not have them. */
const DIFF_FIRST_WORDS = "Then, unless your diff changes only `.acceptance/`, `.changeset/` and markdown under `docs/`, start a subagent that has not seen your reasoning. Write your diff, new files included, to a file in your ticket's folder, give it that file and the diff's base, and ask it to find, read only, every behaviour your diff changes that you meant to keep. Tell it to read the diff first, then to open only the lines the diff cannot answer, such as the callers of what changed, never a whole file by habit, and to answer with its findings only.";

/** The words each arm's brief has for the helper. */
const ASKED: Record<HelperArm, string> = {
  today: "Then start a subagent that has not seen your reasoning, give it your diff and its base, and ask it to find, read only, every behaviour your diff changes that you meant to keep.",
  "diff-first": DIFF_FIRST_WORDS,
};

async function main(argv: readonly string[]): Promise<void> {
  const options = optionsOf(argv);
  mkdirSync(options.out, { recursive: true });
  const faults = JSON.parse(readFileSync(join(HERE, "helper-faults.json"), "utf8")) as HelperFault[];
  const wanted = faults.filter(({ ticket }) => options.only.length === 0 || options.only.includes(ticket));
  const queue = wanted.flatMap((fault) => options.arms.flatMap((arm) => Array.from({ length: options.runs }, (_, at) => ({ fault, arm, nth: at + 1 }))));
  await Promise.all(Array.from({ length: options.jobs }, () => drain(options, queue)));
}

function optionsOf(argv: readonly string[]): HelperOptions {
  const { values } = parseArgs({
    args: [...argv],
    options: { cases: { type: "string" }, out: { type: "string" }, case: { type: "string", multiple: true }, arm: { type: "string", multiple: true }, runs: { type: "string" }, jobs: { type: "string" } },
  });
  const { cases, out } = values;
  if (cases === undefined || out === undefined) throw new Error("--cases and --out are needed");
  const arms = (values.arm ?? ["today", "diff-first"]) as HelperArm[];
  return { cases, out: resolve(out), only: values.case ?? [], arms, runs: Number(values.runs ?? 1), jobs: Number(values.jobs ?? process.env.ATOMAUT_BUDGET_JOBS ?? 3) };
}

/** Runs `queue` one job at a time with `options`; each worker of the pool takes the next. */
async function drain(options: HelperOptions, queue: HelperJob[]): Promise<void> {
  const job = queue.shift();
  if (job === undefined) return;
  await attempt(options, job);
  await drain(options, queue);
}

/** Makes `job` with `options`; a failure is printed, so the pool goes on. */
async function attempt(options: HelperOptions, job: HelperJob): Promise<void> {
  try {
    await make(options, job);
  } catch (error) {
    process.stdout.write(`${job.fault.ticket} ${job.arm}: failed (${String(error).slice(0, 300)})\n`);
  }
}

async function make(options: HelperOptions, job: HelperJob): Promise<void> {
  const { fault: { ticket }, arm, nth } = job;
  const file = join(options.out, `${ticket}-${arm}-${nth}.json`);
  if (existsSync(file)) return;
  const { answer, tree } = await session(options, job);
  const helper = helperSpend(tree, answer.session_id);
  if (helper.helpers === 0) throw new Error("no helper's transcript was found, so the run is not recorded");
  writeFileSync(file, `${JSON.stringify({ ticket, arm, nth, units: unitsIn(answer), helper, result: answer.result }, null, 2)}\n`);
  process.stdout.write(`${ticket} ${arm} ${nth}: ${helper.helpers} helper, ${helper.units} units, ${helper.turns} turns\n`);
}

async function session(options: HelperOptions, job: HelperJob): Promise<HelperSession> {
  const { root, tree, folder } = prepare(options, job);
  const flags = ["-p", promptOf(options, job, folder), ...MODEL, "--setting-sources", "project", "--strict-mcp-config", "--add-dir", folder,
    "--permission-mode", "acceptEdits", "--allowedTools", ...ALLOWED, "--disallowedTools", "NotebookEdit", "--output-format", "json"];
  const child = run("claude", flags, { cwd: tree, timeout: SESSION_MS, maxBuffer: 64 * 1024 * 1024 });
  child.child.stdin?.end();
  const { stdout } = await child;
  writeFileSync(join(root, "answer.json"), stdout);
  return { answer: JSON.parse(stdout) as HelperAnswer, tree };
}

/** The folders of one session, made afresh under `options`' folder and named after `fault`'s ticket, the place of `arm` among those asked and `nth`: its root, the case's tree and the ticket's folder. The session sees this path, so it never carries the arm's name. */
function prepare(options: HelperOptions, { fault, arm, nth }: HelperJob): HelperPrepared {  const root = join(options.out, "work", `${fault.ticket}-${options.arms.indexOf(arm)}-${nth}`);
  rmSync(root, { recursive: true, force: true });
  const folder = join(root, "ticket");
  mkdirSync(folder, { recursive: true });
  return { root, folder, tree: buildTree(options.cases, fault, root) };
}

/** The tree of `fault`'s case of `cases` in `root`: `main` at the pre-work commit, `work` with the merged work and the fault staged, and no remote. */
function buildTree(cases: string, fault: HelperFault, root: string): string {
  const { preWorkCommit } = JSON.parse(readFileSync(join(cases, fault.ticket, "builder", "builder.json"), "utf8")) as BuilderFile;
  const tree = join(root, "trees", fault.ticket, "atomaut");
  mkdirSync(tree, { recursive: true });
  const git = gitIn(tree);
  checkOutBase(git, preWorkCommit);
  git("checkout", "--quiet", "-b", "work");
  git("apply", "--index", "--whitespace=nowarn", resolve(cases, fault.ticket, "held-out", "merged.diff"));
  replaceOnce(tree, fault);
  git("add", "--update");
  return tree;
}

function promptOf(options: HelperOptions, { fault, arm }: HelperJob, folder: string): string {
  const ticket = readFileSync(join(options.cases, fault.ticket, "builder", "ticket.md"), "utf8");
  return `You built the ticket below on the branch \`work\` of this repository, whose base is \`main\`. Your work is staged, not committed. Your ticket's folder is \`${folder}\`.

You are at this step of your brief; do it and nothing else:

${ASKED[arm]}

Run the helper in the foreground and wait for it. Do not change the repository, do not run tests and do not review the diff yourself. End your answer with a section "## Findings": every finding of the helper, one line each, naming the file and what it does wrong, or "none".

<ticket>
${ticket}
</ticket>`;
}

/** What the helpers of the session `id`, run in `tree`, spent and read, from their transcripts; each message counts once, from its last line. */
function helperSpend(tree: string, id: string): HelperSpend {
  const folder = join(homedir(), ".claude", "projects", tree.replaceAll(/[^\dA-Za-z]/gu, "-"), id, "subagents");
  const files = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".jsonl")) : [];
  const spends = files.map((name) => spendOf(readFileSync(join(folder, name), "utf8")));
  const total = (of: SpendFigure): number => spends.reduce((sum, spend) => sum + of(spend), 0);
  return { helpers: files.length, units: total(({ units }) => units), turns: total(({ turns }) => turns), wholeReads: total(({ wholeReads }) => wholeReads), partReads: total(({ partReads }) => partReads) };
}

function spendOf(transcript: string): HelperSpend {
  const lines = transcript.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as TranscriptLine);
  const messages = new Map(lines.flatMap(({ message }) => (message?.usage === undefined ? [] : [[message.id, message.usage] as const]))).values().toArray();
  const reads = lines.flatMap(({ message }) => (Array.isArray(message?.content) ? message.content : [])).filter(({ type, name }) => type === "tool_use" && name === "Read");
  const partReads = reads.filter(({ input }) => input?.offset !== undefined || input?.limit !== undefined).length;
  const units = messages.reduce((sum, used) => sum + unitsOf({
    input: used.input_tokens, cacheWrite5m: used.cache_creation_input_tokens, cacheWrite1h: 0, cacheRead: used.cache_read_input_tokens, output: used.output_tokens,
  }), 0);
  return { helpers: 1, units: Math.round(units), turns: messages.length, wholeReads: reads.length - partReads, partReads };
}

if (import.meta.main) await main(process.argv.slice(2));
