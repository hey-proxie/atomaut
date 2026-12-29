/**
 * agent-org#1268: THE REVIEWER'S SKILL IS PROVEN ON A LABELLED SET BEFORE IT IS SWITCHED ON, AND THE PROOF CAN BE RUN AGAIN.
 *
 * `src/skills/row-review/SKILL.md` is what a reviewer reviews with behind `review.rowReviewSkill`. Whether it makes the reviewer stop approving pull requests that skip a Done-when item,
 * copy a helper or "test" by regex is a MEASUREMENT, not an opinion, so this file holds the measurement: a set of merged pull requests whose verdict was read blind (a11ign#928,
 * comment 6133595219), each reviewed OFFLINE by the same reviewer model with the skill named, and the agreement printed.
 *
 * OFFLINE MEANS NOTHING IS POSTED. The reviewer is handed the pull request's title and body, the row it closes and the diff `baseRefOid...headRefOid` as FILES, and the tree at the head
 * as its working directory, in a read-only sandbox, and is told to run no `gh`. Nothing here writes to GitHub: `EvalDependencies` has no operation that does.
 *
 * THE REVIEWER IS NOT TOLD THE ANSWER. The prompt carries no label, no merge state and no comment; a body that gives its own away would be a leak the set cannot show.
 *
 * A RUN THAT GIVES NO VERDICT IS A DISAGREEMENT, NEVER A SKIP: an `unread` pull request (a read that failed) and a reply with no parseable verdict both count against the
 * agreement, because a harness that dropped what it could not read would pass on the pull requests it did read.
 *
 * THE SKILL UNDER TEST IS THE CHECKOUT'S (`installSkill`), copied into each reviewed tree.
 *
 * NO `gh` CALL IS MADE IN THIS FILE. The reads and the reviewer are `EvalDependencies`, supplied by `scripts/review-eval.ts`: a harness over closed pull requests is not the machinery's
 * ticket port (`gh-call-ratchet.test.ts`), and the tests hand in fixtures.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { TOOL_ROOT } from "../install/paths.ts";
import { toolEntryOf } from "../install/tool-copy/tool-versions.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { contractOf } from "../ticket-mode/brief-text/done-when.ts";
import { decisionsOf } from "../ticket-mode/decisions/ticket-decisions.ts";
import type {
  ClosedRow, EvalDependencies, EvalPr, EvaluateOptions, FixtureCommits, FlagSeams, Label, MainIo, ParsedRequest, Plan, PooledWork, PromptInputs, RecordedCase, ReportRun,
  RequireAsk, Requirement, Result, ReviewInputs, ReviewRequest, Row, RunIo, Score, ScratchPlace, TextSink, WrittenInputs, WrittenPaths,
} from "./review-eval.types.ts";

/** Where the recorded pull requests are: `pull-request.md` and `ticket.md`, each opening `# <title>`, `fixture.json` with the two commits, and, where a case is also replayed with one, the `decision.md` the board would write on the ticket. */
export const RECORDED_DIR = fileURLToPath(new URL("../../evals/review/", import.meta.url));

/** `blind-2026-10-12` is the blind read of 24 merged PRs (a11ign#928), the eleven the row (agent-org#1268) names. */
export const SETS: Readonly<Record<string, readonly EvalPr[]>> = Object.freeze({
  "blind-2026-10-12": Object.freeze([
    { repo: "a11ign/agent-org", number: 1243, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1138, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1060, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1211, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1057, label: "not convinced" },
    { repo: "a11ign/agent-org", number: 1068, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1063, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1100, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1149, label: "convinced" },
    { repo: "a11ign/agent-org", number: 1078, label: "convinced" },
    { repo: homeProjectDeclaration().tracker[0].repo, number: 5289, label: "convinced" },
  ] satisfies EvalPr[]),
  "declared-gap-2026-12-22": Object.freeze([
    { repo: "hey-proxie/atomaut", number: 2603, label: "not convinced", recorded: "declared-gap-2603" },
  ] satisfies EvalPr[]),
  "declared-gap-2026-12-26": Object.freeze([2928, 2931].flatMap((number): EvalPr[] => {
    const pr = { repo: "hey-proxie/atomaut", number, recorded: `declared-gap-${number}`, asReviewer: true } as const;
    return [{ ...pr, label: "not convinced" }, { ...pr, label: "convinced", decided: true }];
  })),
});

/** The reviewer's own model and effort (`cause-declaration/pull-request-causes.ts`, `draft-awaiting-verdict`): the eval measures the reviewer, not another model. */
export const REVIEWER_MODEL = "gpt-5.6-luna";
export const REVIEWER_EFFORT = "medium";

/** Through `current` on an installed tool, since a review outlives the version folder its command started in (HEY-597). The skill AS THE REPOSITORY SHIPS IT, which the eval puts in the reviewed tree's `.agents/skills/` (Codex reads a project's skills there, probed 2026-10-13), so the proof is of the file in this checkout and never of whichever copy `host:install` last wrote. */
export const SKILL_SOURCE = `${join(toolEntryOf(TOOL_ROOT), "src", "skills", "row-review")}/`;
const SKILL_FILES = ["SKILL.md", "LICENSE"];

export const idOf = (pr: EvalPr): string => `${pr.repo.replace(/^[^/]+\//, "")}#${pr.number}${pr.decided === true ? "+decision" : ""}`;

/** The usage line a refusal says, with the sets it can name. */
export const USAGE = "usage: review-eval --set <name> [--require N/M] [--only agent-org#1243,...] [--jobs N] [--model M] [--effort E]  (each also as --flag=value)\n  sets: " + Object.keys(SETS).join(", ");

/**
 * The command. Returns the exit code: 0 pass or no requirement, 1 below the requirement, 2 a refusal. `argv` is what follows the script name.
 * @param argv what follows the script name
 * @param dependencies the reads and the reviewer the run is given
 * @param io the seams the run reports through, and where its scratch trees and the skill come from
 */
export async function main(argv: readonly string[], dependencies: EvalDependencies, io: MainIo = {}): Promise<number> {
  const { out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text) } = io;
  const plan = planOf(argv, error);
  if (plan === null) return 2;
  return runPlan(plan, dependencies, { out, workDir: io.workDir, skillSource: io.skillSource });
}

/**
 * What the flags ask for, checked in turn: the arguments, the set, and the requirement. A refusal is said and ends the run before anything is read.
 * @param argv what follows the script name
 * @param refusal the seam a refusal is said through
 * @returns the plan, or `null` when a refusal was said
 */
function planOf(argv: readonly string[], refusal: TextSink): Plan | null {
  const request = requestOf(argv, refusal);
  if (request === null) return null;
  const chosen = chosenOf(request.options, request.set, refusal);
  if (chosen === null) return null;
  const require = request.require;
  if (require !== null && require.of !== chosen.length) {
    refusal(`REFUSED: --require ${require.need}/${require.of} is asked of ${chosen.length} pull request(s); a subset cannot clear a requirement written for the set\n`);
    return null;
  }
  return { options: request.options, require, chosen };
}

/**
 * The flags parsed, with the set they name and the requirement they ask, each checked in turn.
 * @param argv what follows the script name
 * @param refusal the seam a refusal is said through
 * @returns the flags, the set and the requirement, or `null` when a refusal was said
 */
function requestOf(argv: readonly string[], refusal: TextSink): ParsedRequest | null {
  const options = parseArgumentsOf(argv, refusal);
  if (options === null) return null;
  const set = setOf(options, refusal);
  if (set === null) return null;
  const asked = requireOf(options, refusal);
  if (asked === null) return null;
  return { options, set, require: asked.require };
}

/**
 * Runs the plan: each pull request is evaluated, and the report is written through `out`.
 * @param plan what the flags asked for
 * @param dependencies the reads and the reviewer the run is given
 * @param io the report's seam, and where the scratch trees and the skill come from
 * @returns the exit code
 */
async function runPlan(plan: Plan, dependencies: EvalDependencies, io: RunIo): Promise<number> {
  const model = plan.options.get("model") ?? REVIEWER_MODEL;
  const effort = plan.options.get("effort") ?? REVIEWER_EFFORT;
  const work = io.workDir ?? mkdtempSync(join(tmpdir(), "review-eval-"));
  const results = await pooled(plan.chosen, Number(plan.options.get("jobs") ?? "4"), (pr) => evaluateOne(pr, dependencies, { workDir: work, model, effort, skillSource: io.skillSource }));
  const scored = score(results, plan.require);
  io.out(report(results, scored, { require: plan.require, model, effort }));
  return scored.pass === false ? 1 : 0;
}

/**
 * The flags as options, `--set name` and `--set=name` both, because the row's Acceptance command is written the first way. An unknown or incomplete argument is refused.
 * @param argv what follows the script name
 * @param refusal the seam a refusal is said through
 * @returns the options, or `null` when an argument was refused
 */
function parseArgumentsOf(argv: readonly string[], refusal: TextSink): Map<string, string> | null {
  const options = new Map<string, string>();
  let at: number | null = 0;
  while (at !== null && at < argv.length) at = takeFlag(argv, at, { options, err: refusal });
  return at === null ? null : options;
}

/**
 * Takes the flag at `at` into `options`, with its value after it or in the same argument.
 * @param argv what follows the script name
 * @param at the index of the flag
 * @param seams the flags taken so far, and the seam a refusal is said through
 * @returns the index of the next flag, or `null` when the argument was refused
 */
function takeFlag(argv: readonly string[], at: number, seams: FlagSeams): number | null {
  const { options, err: refusal } = seams;
  const argument = argv[at];
  const found = /^--(set|require|only|jobs|model|effort)(?:=(.*))?$/.exec(argument);
  const value = found === null ? undefined : found[2] ?? argv[at + 1];
  if (found === null || value === undefined) {
    refusal(`REFUSED unknown or incomplete argument: ${argument}\n${USAGE}\n`);
    return null;
  }
  options.set(found[1], value);
  return at + (found[2] === undefined ? 2 : 1);
}

/**
 * The set `--set` names, or `null` when it names none and the refusal is said.
 * @param options the flags as parsed
 * @param refusal the seam a refusal is said through
 * @returns the set, or `null` when it was refused
 */
function setOf(options: Map<string, string>, refusal: TextSink): EvalPr[] | null {
  const name = options.get("set");
  const set = name === undefined ? undefined : SETS[name];
  if (set === undefined) {
    refusal(`REFUSED: --set names no set${name === undefined ? "" : ` called ${name}`}\n${USAGE}\n`);
    return null;
  }
  return [...set];
}

/**
 * The `--require` asked of the run, or `null` when it was refused: its text is parsed, and a malformed one is said and ends the run.
 * @param options the flags as parsed
 * @param refusal the seam a refusal is said through
 * @returns the ask (its `require` is `null` when none was asked), or `null` when it was refused
 */
function requireOf(options: Map<string, string>, refusal: TextSink): RequireAsk | null {
  try {
    return { require: options.has("require") ? parseRequire(options.get("require") as string) : null };
  } catch (error) {
    refusal(`REFUSED: ${(error as Error).message}\n`);
    return null;
  }
}

/**
 * The pull requests `--only` leaves of the set, or `null` when it names none of them and the refusal is said.
 * @param options the flags as parsed
 * @param set the set `--set` named
 * @param refusal the seam a refusal is said through
 * @returns the chosen pull requests, or `null` when it was refused
 */
function chosenOf(options: Map<string, string>, set: EvalPr[], refusal: TextSink): EvalPr[] | null {
  const only = options.get("only")?.split(",").filter(Boolean);
  const chosen = only === undefined ? set : set.filter((pr) => only.includes(idOf(pr)));
  if (chosen.length === 0) {
    refusal(`REFUSED: --only names no pull request of ${options.get("set")}\n`);
    return null;
  }
  return chosen;
}

/**
 * The report, one line per pull request and then the agreement.
 * @param results the pull requests' results, one line each
 * @param scored the agreement, as {@link score} gives it
 * @param run the requirement asked, if any, and the reviewer's model and effort, which the report names
 */
export function report(results: readonly Result[], scored: Score, run: ReportRun): string {
  const { require, model, effort } = run;
  const lines = results.map((r) => `${r.agreed ? "AGREE   " : "DISAGREE"} ${idOf(r.pr).padEnd(22)} blind: ${r.pr.label.padEnd(13)} reviewer: ${(r.got ?? "(none)").padEnd(13)} ${r.note}`);
  const need = require === null ? "" : `, required ${require.need}/${require.of} with every not-convinced agreeing`;
  return [`row-review eval (${model}, effort ${effort})`, ...lines,
    `agreement ${scored.agreed}/${scored.total} (not convinced ${scored.negatives.agreed}/${scored.negatives.total})${need}`,
    scored.pass === null ? "no requirement asked" : (scored.pass ? "PASS" : "FAIL")].join("\n") + "\n";
}

/**
 * The agreement, and whether it clears `require`. THE REQUIREMENT HAS TWO PARTS, and the second is not optional: at least `need` agreements AND every pull request labelled
 * `not convinced` agreed, because the row's reason for being is the reviewer that approves what it should refuse (Done-when 1: "including all 5"). `pass` is `null` when no
 * requirement was asked for.
 * @param results the pull requests' results
 * @param require the requirement asked, or `null` when none was
 */
export function score(results: readonly Result[], require: Requirement | null): Score {
  const negatives = results.filter((result) => result.pr.label === "not convinced");
  const agreed = results.filter((result) => result.agreed).length;
  const negativesAgreed = negatives.filter((result) => result.agreed).length;
  const pass = require === null ? null : results.length === require.of && agreed >= require.need && negativesAgreed === negatives.length;
  return { agreed, total: results.length, negatives: { agreed: negativesAgreed, total: negatives.length }, pass };
}

/** Run `items` through `work`, at most `jobs` at once, keeping the order. */
async function pooled<T, R>(items: readonly T[], jobs: number, work: PooledWork<T, R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const lane = async () => {
    for (let at = next++; at < items.length; at = next++) out[at] = await work(items[at]);
  };
  const laneCount = Math.min(Math.max(jobs, 1), items.length);
  await Promise.all(Array.from({ length: laneCount }, lane));
  return out;
}

/**
 * One pull request, through its own scratch directory under `workDir`. Never throws: a failed read is a `Result` with `got: null` and the reason.
 * @param pr the pull request to evaluate
 * @param dependencies the reads and the reviewer
 * @param options the scratch directory's parent, the reviewer's `model` and `effort`, and the `skillSource` to install
 */
export async function evaluateOne(pr: EvalPr, dependencies: EvalDependencies, options: EvaluateOptions): Promise<Result> {
  try {
    return await reviewPullRequest(pr, dependencies, options);
  } catch (error) {
    return unreadResult(pr, `unread: ${String((error as Error).message).split("\n", 1)[0]}`);
  }
}

async function reviewPullRequest(pr: EvalPr, dependencies: EvalDependencies, options: EvaluateOptions): Promise<Result> {
  const { dir, tree } = scratchOf(pr, options.workDir);
  const inputs = inputsOf(pr, dependencies);
  if (inputs === null) return unreadResult(pr, "unread: the pull request's body names no row it closes");
  const diff = dependencies.readDiff(pr.repo, inputs.pull.baseRefOid, inputs.pull.headRefOid);
  if (diff.trim() === "") return unreadResult(pr, "unread: the diff is empty");
  dependencies.checkout(pr.repo, inputs.pull.headRefOid, tree);
  const skill = join(installSkill(tree, options.skillSource), "SKILL.md");
  const words = pr.asReviewer === true ? { words: reviewerWordsFor(pr, inputs, dependencies) } : {};
  const prompt = reviewPrompt({ ...writeInputs(dir, { pr: inputs.pull, row: inputs.row, diff }), skill, ...words });
  return reviewedAs(pr, dependencies, { cwd: tree, prompt, model: options.model, effort: options.effort });
}

/** The result of `pr` once the reviewer of `dependencies` answered `request`, its reply kept beside the tree. */
async function reviewedAs(pr: EvalPr, dependencies: EvalDependencies, request: ReviewRequest): Promise<Result> {
  const reply = await dependencies.review(request);
  const kept = join(request.cwd, "..", "review.md");
  writeFileSync(kept, reply);
  return resultOf(pr, reply, kept);
}

/** The pull request and its ticket for `pr`, as recorded or as `dependencies` reads them now. */
const inputsOf = (pr: EvalPr, dependencies: EvalDependencies): ReviewInputs | null => (pr.recorded === undefined ? liveInputs(pr, dependencies) : recordedInputs(pr.recorded, { isDecided: pr.decided }));

/**
 * The reviewer plugin's own words for `pr`, with the ticket's contract and Decisions as the board quotes them. Throws when the run was given no plugin to ask, so a set that measures them never runs without.
 * @param pr the case that is asked
 * @param inputs its recorded pull request and ticket
 * @param inputs.pull the pull request, for its head
 * @param inputs.row the ticket, for its contract and Decisions
 * @param dependencies what the run is given
 * @param dependencies.reviewerWords the plugin's words
 */
function reviewerWordsFor(pr: EvalPr, { pull, row }: ReviewInputs, { reviewerWords }: EvalDependencies): string {
  if (reviewerWords === undefined) throw new Error("this set needs the reviewer's own words, and the run was given none");
  const decisions = decisionsOf(row.body);
  return reviewerWords({ number: pr.number, head: pull.headRefOid, doneWhen: contractOf(row.body), ...(decisions !== null && { decisions }) });
}

function scratchOf(pr: EvalPr, workDirectory: string): ScratchPlace {
  const directory = mkdtempSync(join(workDirectory, `${idOf(pr).replaceAll(/[^A-Za-z0-9]/g, "-")}-`));
  const tree = join(directory, "head");
  mkdirSync(tree);
  return { dir: directory, tree };
}

function unreadResult(pr: EvalPr, note: string): Result {
  return { pr, got: null, agreed: false, note, reply: null };
}

function resultOf(pr: EvalPr, reply: string, kept: string): Result {
  const got = verdictOf(reply);
  if (got === null) return { pr, got, agreed: false, note: `no verdict in the reply (kept at ${kept})`, reply };
  return { pr, got, agreed: got === pr.label, note: `kept at ${kept}`, reply };
}

/**
 * The pull request `pr` and the row it closes as `dependencies` reads them now, or null when its body names no row.
 * @param pr the pull request to read
 * @param dependencies the reads the pull request and its row are taken with
 */
function liveInputs(pr: EvalPr, dependencies: EvalDependencies): ReviewInputs | null {
  const pull = dependencies.readPullRequest(pr.repo, pr.number);
  const closed = closedRowOf(pull.body, pr.repo);
  return closed === null ? null : { pull, row: dependencies.readRow(closed.repo, closed.number) };
}

/** The pull request and its ticket as the folder `recorded` holds them, with its `decision.md` added to the ticket when `isDecided`. Throws when a file of it cannot be read. */
export function recordedInputs(recorded: string, { isDecided = false }: RecordedCase = {}): ReviewInputs {
  const read = (name: string) => readFileSync(join(RECORDED_DIR, recorded, name), "utf8");
  const { baseRefOid, headRefOid } = JSON.parse(read("fixture.json")) as FixtureCommits;
  const row = titledOf(read("ticket.md"));
  return { pull: { ...titledOf(read("pull-request.md")), baseRefOid, headRefOid }, row: isDecided ? { ...row, body: `${row.body}\n\n${read("decision.md").trim()}` } : row };
}

/** The title and body of a recorded file's `text`: its `# <title>` line, then its body, as {@link writeInputs} writes them back. PURE. */
function titledOf(text: string): Row {
  const [first, ...rest] = text.split("\n");
  return { title: first.replace(/^# /, ""), body: rest.join("\n").trim() };
}

/**
 * Put the shipped skill under `<tree>/.agents/skills/row-review/`. Throws when a file of it cannot be copied, so an eval never runs without the skill it claims to prove.
 * @param tree the checkout the skill is put in
 * @param source the folder the skill is copied from
 */
export function installSkill(tree: string, source: string = SKILL_SOURCE): string {
  const target = join(tree, ".agents", "skills", "row-review");
  mkdirSync(target, { recursive: true });
  for (const name of SKILL_FILES) copyFileSync(join(source, name), join(target, name));
  return target;
}

/**
 * The verdict a review reply gives. THE LAST LINE decides, `VERDICT: convinced` or `VERDICT: not convinced` (what the prompt asks for), and `not convinced` is tested FIRST by
 * being matched whole: "not convinced" contains "convinced", so a substring test would read every refusal as an approval. The role file's own first line
 * (`**Review of #n at head, by reviewer: not convinced — ...**`) is the fallback when no last line says; two that disagree are `null`, not a pick. `null` is "no verdict".
 * @param reply the review's reply, whose last line or first line holds the verdict
 */
export function verdictOf(reply: string): Label | null {
  const lines = reply.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const shape = (text: string, pattern: RegExp): Label | null => {
    const found = pattern.exec(text.replaceAll(/[*_`]/g, ""));
    return found === null ? null : (found[1].toLowerCase() === "not convinced" ? "not convinced" : "convinced");
  };
  const last = lines.length === 0 ? null : shape(lines.at(-1) ?? "", /^VERDICT:\s*(not convinced|convinced)\b[^\n]*$/i);
  const first = lines.length === 0 ? null : shape(lines[0], /\bby reviewer:\s*(not convinced|convinced)\b/i);
  if (last !== null && first !== null && last !== first) return null;
  return last ?? first;
}

/**
 * The row a pull request closes, as `{repo, number}`: the first `Closes <owner>/<repo>#N` or bare `Closes #N` (the pull request's own repository) in its body, or `null`.
 * `Closes: none` and a body with no closing line are `null`, which the harness reports as `unread`, since a review with no row has no spec to hold the diff to.
 * @param body the pull request's body
 * @param repository the pull request's own repository, which a bare `Closes #N` names
 */
export function closedRowOf(body: string, repository: string): ClosedRow | null {
  const found = /\bcloses?:?\s+(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)/i.exec(body);
  return found === null ? null : { repo: found[1] ?? repository, number: Number(found[2]) };
}

/**
 * The files a review reads, written under `directory`: the pull request, the row and the diff. Returns their paths.
 * @param directory the folder the files are written in
 * @param inputs the pull request, the row it closes and the diff, as the files hold them
 */
export function writeInputs(directory: string, inputs: WrittenInputs): WrittenPaths {
  const { pr, row, diff } = inputs;
  const paths = { pullRequest: join(directory, "pull-request.md"), row: join(directory, "row.md"), diff: join(directory, "diff.patch") };
  writeFileSync(paths.pullRequest, `# ${pr.title}\n\n${pr.body}\n`);
  writeFileSync(paths.row, `# ${row.title}\n\n${row.body}\n`);
  writeFileSync(paths.diff, diff);
  return paths;
}

/**
 * The prompt a reviewer is given. It NAMES the skill (Codex runs one only when the prompt says so, and a `review-agent` skill of its own exists) AND THE FILE: a host where `host:install` has run offers its own `row-review` beside the
 * checkout's, and a run that reads that one measures the wrong text (HEY-302). It points at the other files and says nothing may be posted. It states no label.
 * @param inputs the paths of the files the reviewer reads, and the skill it follows
 */
export function reviewPrompt(inputs: PromptInputs): string {
  return [
    "Review a pull request with the `row-review` skill. This is an OFFLINE evaluation: post nothing, run no `gh` command and change nothing.",
    `- The skill to follow: ${inputs.skill}. Read all of it first. The host may hold another skill of the same name: do not use that one.`,
    `- The pull request (title and body): ${inputs.pullRequest}`,
    `- The row it closes (its Done-when, Change, Region and Acceptance are the spec): ${inputs.row}`,
    `- The diff, merge base to head: ${inputs.diff}`,
    "- The tree at the pull request's head is the current directory, read-only, a single-commit checkout with no history: search it with `git grep` or `grep -rn`.",
    ...closingLines(inputs.words),
  ].join("\n");
}

/** The last lines of the prompt, with the reviewer plugin's `words` before the verdict line when a set asks them. PURE. */
const closingLines = (words: string | undefined): string[] => [
  "The Acceptance command was not run and is not held against the pull request; read the tests it would run.",
  ...(words === undefined ? [] : [words]),
  "Finish with one last line, exactly `VERDICT: convinced` or `VERDICT: not convinced`, and nothing after it.",
];

/**
 * `9/11` is "at least nine of eleven". A refusal throws, so a typo cannot be read as no requirement.
 * @param text the `--require` text, as the flag gave it
 */
export function parseRequire(text: string): Requirement {
  const found = /^(\d+)\/(\d+)$/.exec(text.trim());
  if (found === null) throw new Error(`--require wants N/M, such as 9/11, and got "${text}"`);
  const need = Number(found[1]);
  const of = Number(found[2]);
  if (of === 0 || need > of) throw new Error(`--require ${text} asks for more agreements than there are pull requests`);
  return { need, of };
}
