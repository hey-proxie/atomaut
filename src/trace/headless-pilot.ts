#!/usr/bin/env node
// @ts-check
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { agentArgs as agentArguments, profileFor } from "../worker-profile.ts";
import { addressed, PRIMARY_CHECKOUT } from "../wake/fyi-queue.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands.ts";
import { declaredFleetAnswer } from "../acceptance-commands/command-classes-and-declarations.ts";
import { extractLabeledSection } from "../specs/region-paths.ts";
import { REPO } from "../project/project-identity.ts";
import { rows } from "../plugins/rows.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { eventsOfTranscript, repriceEvents } from "./store.ts";
import { attempt } from "../lib/attempt.ts";
import type { Caps, Dependencies, GhRun, LogLine, EarlyRefusalInput, Issue, IssueRefusalInput, LaunchInput, NamedRefusalInput, PilotOptions, PilotOrderInput, PilotOutcome, PilotRun, RecordInputs, Refusal, RowRefusalInput, Spawn, TraceCostInput, TraceCost, WorktreeInput, WorktreeRunInput } from "./headless-pilot.types.ts";

/** The cause whose profile a per-row engineer is spawned with (`SPAWN_CAUSES` in wake.ts). */
export const PILOT_CAUSE = "ready-row-unclaimed";
export const ORDER_PREVIEW_LINES = 20;
const MINUTE_MS = 60_000;
/** A run is bounded by its turn and dollar caps; this is only the backstop for a `claude` that hangs. */
const CLAUDE_TIMEOUT_MS = 180 * MINUTE_MS;
const ACCEPTANCE_TIMEOUT_MS = 60 * MINUTE_MS;
const OUTPUT_BUFFER_BYTES = 512 * 1024 * 1024;
const FLAGS = ["--row=", "--named-on=", "--max-turns=", "--max-budget-usd=", "--dry-run", "--scratch=", "--checkout=", "--record-dir="];

/** The paragraph appended to the pane worker's order: the only text this form adds, because a measurement that merges or comments on the row it measures measures something else. */
export const MEASUREMENT_TAIL = "THIS RUN IS A MEASUREMENT ON A THROWAWAY WORKTREE (#4184), NOT THE ROW'S BUILD. Do the work and make the row's Acceptance pass in this directory, "
  + "but do not push, do not open a pull request, do not label or comment on the row or any issue, and do not run `atomaut pr:open`, `row-claim` or `fleet:*`. "
  + "This worktree is deleted when you finish; a pane worker builds the row afterwards.";

/**
 * The one thing every refusal and every record is keyed by.
 * @param refusal the refusal's name, a key such as `not-named`
 * @param why the sentence a person reads about it
 */
const refuse = (refusal: string, why: string): Refusal => ({ refusal, why });

/**
 * The stream-json line `claude -p --input-format stream-json` reads as one user turn.
 * @param text the order's text, sent as the one user turn
 */
export const userTurn = (text: string) => `${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`;

/**
 * `success` IS TRUE ONLY WHEN BOTH ARE: the run ended on `subtype: success` AND the Acceptance exited 0. A stop at a cap (`error_max_turns`, a budget stop) is false and is WRITTEN: the cap is
 * the cost of this form and a dropped failure would flatter it.
 * @param subtype the result's subtype, `success` or a stop such as `error_max_turns`
 * @param acceptanceExit the Acceptance's exit code, or null when there is none
 */
export const isSuccessful = (subtype: string | null, acceptanceExit: number | null) => subtype === "success" && acceptanceExit === 0;

/**
 * Where a run's throwaway worktree lives.
 * @param scratch the scratch directory the worktrees are made in
 * @param row the row number the worktree is for
 */
export const worktreePathFor = (scratch: string, row: number) => join(scratch, `wt-${row}`);

async function main() {
  const argv = normalizeArgv(process.argv.slice(2));
  refuseUnknownFlags(FLAGS, { entry: import.meta.url, argv, command: "node src/trace/headless-pilot.ts" });
  const got = await runPilot(pilotOptionsOf(argv), pilotDependenciesOf(argv));
  if ("refused" in got) exitRefused(got.refused);
}

function pilotOptionsOf(argv: string[]) {
  return {
    row: numberFlag(argv, "row") ?? NaN, namedOn: numberFlag(argv, "named-on") ?? NaN, dryRun: argv.includes("--dry-run"),
    caps: { maxTurns: numberFlag(argv, "max-turns"), maxBudgetUsd: numberFlag(argv, "max-budget-usd") },
  };
}

function pilotDependenciesOf(argv: string[]) {
  const dependencies = { scratch: flagValue(argv, "scratch"), checkout: flagValue(argv, "checkout"), recordDir: flagValue(argv, "record-dir") };
  return Object.fromEntries(Object.entries(dependencies).filter(([, v]) => v !== undefined));
}

function exitRefused(refused: Refusal): void {
  process.stderr.write(`headless-pilot: REFUSED (${refused.refusal}): ${refused.why}\n`);
  process.exit(2);
}

function numberFlag(argv: string[], name: string): number | undefined {
  const raw = flagValue(argv, name);
  return raw === undefined || raw === "" ? undefined : Number(raw);
}

/**
 * `--row 4` and `--row=4` are the same flag: the row's usage line is the space form and `flagValue` reads only the `=` form, so the space form is joined to its value first.
 * A value flag at the end of the line with no value stays as it is and reads as absent.
 * @param argv the command-line arguments, after the program and the script
 */
export function normalizeArgv(argv: string[]) {
  const valued = new Set(FLAGS.filter((f) => f.endsWith("=")).map((f) => f.slice(0, -1)));
  const out: string[] = [];
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex += 1) {
    const isJoins = valued.has(argv[argumentIndex]) && argumentIndex + 1 < argv.length && !argv[argumentIndex + 1].startsWith("--");
    out.push(isJoins ? `${argv[argumentIndex]}=${argv[++argumentIndex]}` : argv[argumentIndex]);
  }
  return out;
}

/**
 * One pilot run for a row: refused with the reason, printed only on a dry run, or run and recorded.
 * The label is `pilot-<row>`, not `worker-<row>`, so the pane worker that builds the row afterwards keeps its own cost under its own name.
 * @param options what to run
 * @param options.row the row the worker builds
 * @param options.namedOn the row whose body lists the pilot's rows
 * @param options.caps the most turns and dollars it may spend
 * @param options.dryRun print the command and the order, and start nothing
 * @param dependencies what stands in for `gh`, `git`, the process start, the Claude binary and the folders in a test
 */
export async function runPilot(options: PilotOptions, dependencies: Dependencies = {}): Promise<PilotOutcome> {
  const environment = resolved(dependencies);
  const { row, namedOn, caps, dryRun } = options;
  const early = earlyRefusal({ row, caps, namedOn });
  if (early) return { refused: early };
  const issue = readIssue(environment.gh, row);
  const namedBody = readIssue(environment.gh, namedOn).body;
  const late = rowRefusal({ row, namedOn, namedBody, issue });
  if (late) return { refused: late };
  return worktreeRun({ issue, caps, dryRun, row, namedOn }, environment);
}

function worktreeRun({ issue, caps, dryRun, row, namedOn }: WorktreeRunInput, environment: ReturnType<typeof resolved>): PilotOutcome {
  const worktree = worktreePathFor(environment.scratch, row);
  if (existsSync(worktree)) return { refused: refuse("worktree-exists", `${worktree} already exists: a leftover to look at, not one to delete unseen`) };
  const branch = `pilot/headless-${row}`;
  const arguments_ = launchArguments(caps as Caps);
  const order = pilotOrder({ issue, label: `pilot-${row}`, worktree, branch });
  if (dryRun) {
    printDryRun(arguments_, order, environment.out);
    return { dryRun: true, args: arguments_, order };
  }
  return workAndReport({ issue, caps: caps as Caps, args: arguments_, order, worktree, branch, row, namedOn }, environment);
}

function workAndReport(run: PilotRun, environment: ReturnType<typeof resolved>) {
  const done = work(run, environment);
  environment.out(`row #${run.row}: success=${done.record.success} (record ${done.path}; the CLI's own total_cost_usd is printed beside the trace store's and not used)`);
  return done;
}

/**
 * Every refusal that needs no row read: an odd row is the pane arm's, and a cap that is missing is one the launch form has no default for.
 * @param options the row, the caps and the issue that names the row
 * @param options.row the row number to work
 * @param options.caps the turn and dollar caps, each possibly missing
 * @param options.namedOn the issue whose `Pilot-rows:` line lists the row
 */
export function earlyRefusal({ row, caps, namedOn }: EarlyRefusalInput): Refusal | null {
  if (!Number.isSafeInteger(row) || row <= 0) return refuse("bad-row", `--row must be a row number, got ${row}`);
  if (!Number.isSafeInteger(namedOn) || namedOn <= 0) return refuse("no-named-on", "--named-on must name the issue whose `Pilot-rows:` line lists this row");
  if (row % 2 !== 0) return refuse("odd-row", `row #${row} is odd: the pane arm works an odd row, as usual`);
  if (caps.maxTurns === undefined) return refuse("missing-cap", "--max-turns is required: the headless form has no default");
  if (caps.maxBudgetUsd === undefined) return refuse("missing-cap", "--max-budget-usd is required: the headless form has no default");
  return null;
}

/**
 * Every refusal that needs the row and the issue naming it. ABSENCE IS NOT AN ANSWER: a row with no `## Fleet` section is refused as unreadable, never passed as `No`.
 * @param options the row, the issue that names it, and the row's own issue
 * @param options.row the row number to check
 * @param options.namedOn the issue whose `Pilot-rows:` line lists the row
 * @param options.namedBody the body of that named issue
 * @param options.issue the row's issue, as the platform reads it
 */
export function rowRefusal({ row, namedOn, namedBody, issue }: RowRefusalInput): Refusal | null {
  return namedRefusal({ row, namedOn, namedBody }) ?? issueRefusal({ row, issue });
}

function namedRefusal({ row, namedOn, namedBody }: NamedRefusalInput): Refusal | null {
  const named = pilotRowsOf(namedBody);
  if (named === null) return refuse("not-named", `#${namedOn} carries no single \`Pilot-rows:\` line, so no row is named for the pilot`);
  if (!named.includes(row)) return refuse("not-named", `row #${row} is not in #${namedOn}'s \`Pilot-rows:\` line (${named.join(", ")}): only a row product-manager has named is run`);
  return null;
}

function issueRefusal({ row, issue }: IssueRefusalInput): Refusal | null {
  if (issue.state !== "OPEN") return refuse("not-open", `row #${row} is ${issue.state}, not OPEN`);
  const claimed = issue.labels.map((label) => label.name).find((name) => name.startsWith(SESSION_PREFIX));
  if (claimed) return refuse("claimed", `row #${row} already carries \`${claimed}\`: it is being worked`);
  const fleet = fleetAnswerOf(issue.body);
  if (fleet !== "no") return refuse("fleet", `row #${row}'s \`## Fleet\` is ${fleet === "yes" ? "Yes" : "not a plain No (absent or prose)"}: a pilot row never touches the fleet or the lab`);
  const acceptance = extractAcceptanceSection(issue.body);
  if (acceptance.kind !== "commands") return refuse("no-acceptance", `row #${row}'s Acceptance is ${acceptance.kind}, so there is no command whose exit says success`);
  return null;
}

/**
 * The row's own answer to "does it need the fleet or the lab": the template's full-question section (`declaredFleetAnswer`), else the `## Fleet` section this row family carries.
 * The platform reader knows only the first, and a row written with the second would otherwise read as undeclared. The first word decides, as it does there; anything else is `null`.
 * @param body the row's issue body, as GitHub has it
 */
export function fleetAnswerOf(body: string): "no" | "yes" | null {
  const declared = declaredFleetAnswer(body);
  if (declared !== null) return declared;
  const word = (extractLabeledSection(body, "Fleet") ?? "").replace(/^[\s*_`]+/, "");
  if (/^(?:no|neither)(?=$|[\s.,:;!—–])/i.test(word)) return "no";
  return /^(?:yes|both)(?=$|[\s.,:;!—–])/i.test(word) ? "yes" : null;
}

/**
 * The row numbers on an issue's `Pilot-rows:` line. TWO such lines are ambiguous and read as none: the script does not choose between them.
 * Returns `null` when the issue has no single `Pilot-rows:` line
 * @param body the issue's body, as GitHub has it
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a null body (an issue with none) is a real input, and a default parameter would only take undefined
export function pilotRowsOf(body: string | null): number[] | null {
  const lines = (body ?? "").split("\n").filter((line) => /^\s*(?:[-*]\s*)?\**Pilot-rows:/i.test(line));
  if (lines.length !== 1) return null;
  return lines[0].replace(/^[^:]*:/, "").matchAll(/\d+/g).map((m) => Number(m[0])).toArray();
}

/**
 * The first-contact order a pane worker would get for this row, plus {@link MEASUREMENT_TAIL}. `addressed` is wake.ts's, handed the facts a spawn hands it.
 * @param options the row's issue, the session label, and where the worktree and branch are
 * @param options.issue the row's issue, as the platform reads it
 * @param options.label the session label the order is addressed to
 * @param options.worktree the throwaway worktree the run works in
 * @param options.branch the branch the worktree is on
 */
export function pilotOrder({ issue, label, worktree, branch }: PilotOrderInput) {
  const order = { session: label, prompt: "", title: issue.title, cause: PILOT_CAUSE };
  const claimed = { row: issue.number, branch, launchDir: worktree, worktree };
  return `${addressed(order, label, { spawned: claimed, engineers: [] })}\n\n${MEASUREMENT_TAIL}`;
}

export function launchArguments(caps: Caps) {
  const profile = profileFor(PILOT_CAUSE);
  if ("refusal" in profile) throw new Error(profile.refusal);
  return agentArguments(profile, { headless: caps });
}

function readIssue(gh: GhRun, number: number): Issue {
  return rows().rowSnapshotOf({ repo: REPO, number, run: (arguments_) => { assertGhRead(arguments_); return gh(arguments_); } });
}

/** THE GUARD THAT MAKES "READ-ONLY" A PROPERTY OF THE CODE: `issue view` and a GET `api` are the only calls this script may make through `gh`. Anything else throws before it is sent.
 * @param arguments_ the `gh` arguments the script would send
 */
export function assertGhRead(arguments_: string[]) {
  const [group, verb] = arguments_;
  const isView = group === "issue" && verb === "view";
  const isWrites = arguments_.some((a, i) => /^(-X|--method)$/.test(a) && arguments_[i + 1]?.toUpperCase() !== "GET" || /^(-f|-F|--field|--raw-field|--input)$/.test(a));
  const isAllowed = isView || (group === "api" && !isWrites);
  if (isAllowed) return;
  throw new Error(`headless-pilot is read-only against the org: refused \`gh ${arguments_.join(" ")}\``);
}

/**
 * The run's collaborators, each defaulted unless the caller overrides it. The git calls use the named checkout and a scrubbed environment, so a leaked GIT_DIR cannot send them to another repository.
 * @param dependencies the overrides a caller passes, each optional
 */
function resolved(dependencies: Dependencies) {
  const checkout = dependencies.checkout ?? PRIMARY_CHECKOUT;
  return {
    gh: dependencies.gh ?? ((arguments_) => rows().runnerWith({})(arguments_)),
    git: dependencies.git ?? ((arguments_) => execFileSync("git", arguments_, { cwd: checkout, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })),
    spawn: dependencies.spawn ?? spawnSync,
    claudeBin: dependencies.claudeBin ?? "claude", scratch: dependencies.scratch ?? join(tmpdir(), "headless-pilot"), checkout,
    recordDir: dependencies.recordDir ?? stateEntryPath("headless-pilot"), configDir: dependencies.configDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"),
    out: dependencies.out ?? ((line) => process.stdout.write(`${line}\n`)),
  };
}

/**
 * Work the row in the throwaway worktree and say what happened. The worktree is removed in `finally`, so a run that throws is cleaned up as well as one that finishes.
 * @param run the row's claimed facts and the launch arguments and order
 * @param environment the collaborators from `resolved`
 */
function work(run: PilotRun, environment: ReturnType<typeof resolved>) {
  const remove = addWorktree({ git: environment.git, checkout: environment.checkout, worktree: run.worktree, branch: run.branch });
  try {
    const record = measuredRecord(run, environment);
    return { record, path: writeRecord(environment.recordDir, run.row, record) };
  } finally {
    remove();
  }
}

function measuredRecord(run: PilotRun, environment: ReturnType<typeof resolved>) {
  const launched = launchClaude({ claudeBin: environment.claudeBin, args: run.args, order: run.order, cwd: run.worktree }, environment.spawn);
  const stream = readStream(launched.stdout);
  const section = extractAcceptanceSection(run.issue.body);
  const acceptanceExit = section.kind === "commands" ? runAcceptance(section.commands, run.worktree, environment.spawn) : null;
  return recordOfRun(run, environment, { launched, stream, acceptanceExit });
}

function recordOfRun(run: PilotRun, environment: ReturnType<typeof resolved>, { launched, stream: { sessionId, result }, acceptanceExit }: RecordInputs) {
  const session = sessionId ?? result?.session_id ?? null;
  const subtype = result?.subtype ?? null;
  return {
    row: run.row, namedOn: run.namedOn, sessionId: session, claudeVersion: claudeVersion(environment.claudeBin, environment.spawn), caps: run.caps,
    resultSubtype: subtype, exitCode: launched.exit, launchError: launched.launchError, numTurns: result?.num_turns ?? null,
    cliTotalCostUsd: result?.total_cost_usd ?? null, ...traceCost({ sessionId: session, configDir: environment.configDir }),
    acceptanceExitCode: acceptanceExit, success: isSuccessful(subtype, acceptanceExit),
  };
}

function claudeVersion(claudeBin: string, spawn: Spawn) {
  const ran = spawn(claudeBin, ["--version"], { encoding: "utf8" });
  return ran.status === 0 ? ran.stdout.trim() : null;
}

/**
 * Launch `claude` in the worktree with the order on stdin. A `claude` that cannot start is a run that ended with nothing, and is returned as one.
 * `git push` fails here because the push address points at nothing. That is not full containment: `gh` stays usable, since the worker must read its row, so a comment or label by it is possible.
 * @param options the binary, its arguments, the order and the directory it runs in
 * @param options.claudeBin the `claude` binary to run
 * @param options.args the arguments to pass it
 * @param options.order the first-contact order, sent on stdin
 * @param options.cwd the directory the run starts in
 * @param spawn what starts it
 */
function launchClaude({ claudeBin, args, order, cwd }: LaunchInput, spawn: Spawn) {
  const environment = { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "remote.origin.pushurl", GIT_CONFIG_VALUE_0: "headless-pilot-refuses-push" };
  const ran = spawn(claudeBin, args, { cwd, env: environment, input: userTurn(order), encoding: "utf8", timeout: CLAUDE_TIMEOUT_MS, maxBuffer: OUTPUT_BUFFER_BYTES });
  return { exit: ran.status, launchError: ran.error ? String(ran.error.message) : null, stdout: ran.stdout ?? "" };
}

/**
 * One record per row. A record already there is a measurement and is renamed aside, never overwritten.
 * @param directory the directory the records are kept in
 * @param row the row number, which names the file
 * @param record the measured record to write
 */
function writeRecord(directory: string, row: number, record: object) {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `${row}.json`);
  if (existsSync(path)) renameSync(path, join(directory, `${row}.${statSync(path).mtimeMs}.json`));
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  return path;
}

/**
 * Add the throwaway worktree on its own branch off `origin/main`, and the function that removes both. The branch is `pilot/…`, a namespace nothing else writes, so `-B` resets only a
 * leftover of this script's own.
 * @param options the git runner, the checkout, and the worktree and branch to add
 * @param options.git runs a git command and returns its output
 * @param options.checkout the repository checkout the worktree belongs to
 * @param options.worktree the directory of the worktree
 * @param options.branch the branch the worktree is on
 */
function addWorktree({ git, checkout, worktree, branch }: WorktreeInput) {
  git(["-C", checkout, "fetch", "--quiet", "origin", "main"]);
  git(["-C", checkout, "worktree", "add", "-B", branch, worktree, "origin/main"]);
  return () => {
    git(["-C", checkout, "worktree", "remove", "--force", worktree]);
    rmSync(worktree, { recursive: true, force: true });
    git(["-C", checkout, "worktree", "prune"]);
    git(["-C", checkout, "branch", "-D", branch]);
  };
}

/**
 * The row's own Acceptance, as written, in the worktree. Its exit is the first non-zero command's, else 0.
 * @param commands the Acceptance's shell commands, in order
 * @param cwd the worktree the commands run in
 * @param spawn what starts each command's shell
 */
export function runAcceptance(commands: string[], cwd: string, spawn: Spawn = spawnSync) {
  for (const command of commands) {
    const exit = exitOfCommand(command, cwd, spawn);
    if (exit !== 0) return exit;
  }
  return 0;
}

function exitOfCommand(command: string, cwd: string, spawn: Spawn) {
  const ran = spawn("bash", ["-c", command], { cwd, encoding: "utf8", timeout: ACCEPTANCE_TIMEOUT_MS, maxBuffer: OUTPUT_BUFFER_BYTES });
  return ran.status ?? 1;
}

/**
 * The trace store's dollars for one transcript, found by session id under `<config>/projects/*`.
 * The CLI's own `total_cost_usd` is not used, because it is computed at an old cache-read rate. A turn with no price makes the sum a floor, and a transcript that cannot be found makes it null, never 0.
 * @param options the session to find and the config directory to look in
 * @param options.sessionId the session id the transcript is named by, or null
 * @param options.configDir the Claude config directory
 */
export function traceCost({ sessionId, configDir }: TraceCostInput): TraceCost {
  const none = { traceCostUsd: null, traceApiCalls: null, unpricedTurns: null, transcript: null };
  const root = join(configDir, "projects");
  if (sessionId === null || !existsSync(root)) return none;
  const directory = readdirSync(root).find((name) => existsSync(join(root, name, `${sessionId}.jsonl`)));
  if (directory === undefined) return none;
  const file = join(root, directory, `${sessionId}.jsonl`);
  const read = eventsOfTranscript({ text: readFileSync(file, "utf8"), file, ledger: [], rowRepo: REPO });
  const turns = repriceEvents(read.events).filter((event) => event.kind === "turn");
  const priced = turns.map((turn) => turn.costUsd).filter((cost) => typeof cost === "number");
  return { traceCostUsd: priced.reduce((sum, cost) => sum + cost, 0), traceApiCalls: turns.length, unpricedTurns: turns.length - priced.length, transcript: file };
}

/** What the stream says happened: the session id (from `init`, else the result) and the `result` record's fields. A stream with no `result` line is a run that did not finish.
 * @param stdout the run's whole standard output, one JSON record per line
 */
export function readStream(stdout: string) {
  let sessionId = null;
  let result = null;
  const records = stdout.split("\n").map(parsedStreamLine);
  for (const record of records) {
    if (typeof record?.session_id === "string") sessionId ??= record.session_id;
    if (record?.type === "result") result = record;
  }
  return { sessionId, result };
}

/** `line` as JSON, or `undefined`: a non-JSON line is the CLI's chatter, and the result line is what counts, its absence being recorded. */
function parsedStreamLine(line: string) {
  const parsed = attempt(() => JSON.parse(line));
  return parsed.ok ? parsed.value : undefined;
}

/**
 * The dry run's whole output: nothing is launched and no worktree is made.
 * @param arguments_ the `claude` arguments that would be used
 * @param order the first-contact order that would be sent
 * @param out the function that prints each line
 */
function printDryRun(arguments_: string[], order: string, out: LogLine) {
  out(`claude ${arguments_.map((a) => JSON.stringify(a)).join(" ")}`);
  out(`--- the order's first ${ORDER_PREVIEW_LINES} lines ---`);
  for (const line of order.split("\n").slice(0, ORDER_PREVIEW_LINES)) out(line);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`headless-pilot: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exit(1);
  }
}
