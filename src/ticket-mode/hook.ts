// @ts-check
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { factOf } from "../lib/unreadable.ts";
import { isBoardMcpTool } from "../mcp/tool-names.ts";
import { trackerRenamedTools } from "../plugins/registry.ts";
import { judgedName } from "../plugins/renamed-tools.ts";
import type { CreatedRecord, FolderSettings, PullNowReply, StopFields, StopPayload, ToolPayload } from "./hook.types.ts";
import { postToolVerdict } from "./hook/bash/after-tool.ts";
import { bashVerdict } from "./hook/bash/bash-verdict.ts";
import { BOARD_MCP_WHY } from "./hook/bash/command-refusals.ts";
import { BOARD_KEY_REFUSAL, isKeyFile,KEY_READERS } from "./hook/bash-refusals.ts";
import { checkGate } from "./hook/check-gate.ts";
import { writerGrants } from "./hook/created-tickets.ts";
import { mcpToolCallVerdict } from "./hook/mcp-tool-verdicts.ts";
import { planFileNames } from "./hook/plan-retry-stops.ts";
import { reviewedVerdict } from "./hook/pre-pr-review.ts";
import type { GitGiven } from "./hook/pre-pr-review/reviewed-content.types.ts";
import { ALLOW, errorLine, refuse } from "./hook/refusal.ts";
import type { HookResult } from "./hook/refusal.types.ts";
import { releasedRefusal } from "./hook/released-files.ts";
import { markStopActive, readOutcomeFile, stopOutcome } from "./hook/stop-run.ts";
import type { StopOptions } from "./hook/stop-types.types.ts";
import { approvedPulls, machineConnectors, machineRefusals, protectedFiles, publishConnectors, resolveWritePath } from "./hook/ticket-folder-settings.ts";
import { FILE_TOOLS, fileVerdict, skillVerdict } from "./hook/tool-verdicts.ts";
import type { ToolVerdictOptions } from "./hook/tool-verdicts.types.ts";
import { PAPERWORK_COMMAND, paperworkAnswerOf, unreadOf } from "./paperwork/command-read.ts";
import type { PaperworkAnswer } from "./paperwork/command-read.types.ts";
import { heldUrls, readHeldPulls } from "./pull-opening/held-pulls.ts";
import { defaultBranchOf } from "./pull-opening/pr-base-rule.ts";
import { readOpenedRecord } from "./pull-reading/opened-record.ts";
import type { PullNow } from "./pull-reading/pull-now-command.types.ts";
import { readCreated } from "./run-filing/writer/created-tickets.ts";
import { searchRootsIn } from "./wide-search/search-roots.ts";
import { wideSearchRefusal } from "./wide-search/wide-search.ts";
import { OUTCOME_FILE, READY_FILE, STOP_ACTIVE_FILE, STOP_COUNT_FILE, WRITER_FILE } from "./worker-files/worker-files.ts";

export { trackerWritings, writerGrants } from "./hook/created-tickets.ts";
export { isHeldCommand, prReviewEvent, prReviewRefusal, prReviewSetting } from "./hook/pre-pr-review.ts";
export type { HookResult } from "./hook/refusal.types.ts";
export { readOutcomeFile } from "./hook/stop-run.ts";
export { MAX_STOP_REFUSALS } from "./hook/stop-types.ts";
export type { OutcomeRead } from "./hook/stop-types.types.ts";
export { approvedPulls, machineConnectors, machineRefusals, protectedFiles, publishConnectors, resolveWritePath } from "./hook/ticket-folder-settings.ts";
export { publisherSkills } from "./hook/tool-verdicts.ts";

/** The most a git run may answer: a whole diff of a large change. */
const GIT_BUFFER = 256 * 1024 * 1024;

/** The events the hook answers: the Stop, PreToolUse and PostToolUse hooks a worker's settings name (`worker-files.ts`'s `workerSettings`). */
const HOOK_EVENTS: ReadonlySet<string> = new Set(["stop", "pre-tool-use", "post-tool-use"]);

/**
 * The hook's verdict on one event. A payload or a count it cannot read is allowed out loud, since a hook that refused on what it could not read would stop every worker.
 * @param stdin the event's payload, as JSON text
 * @param argv the event's name, then the ticket folder
 */
export function main(stdin: string, argv: string[]): HookResult {
  const [event, ticketDirectory] = argv;
  return ticketDirectory && HOOK_EVENTS.has(String(event)) ? eventVerdict(stdin, String(event), ticketDirectory) : usageAllowed();
}

function usageAllowed(): HookResult {
  return { code: 0, say: [`ticket:hook: usage is ticket:hook stop|pre-tool-use|post-tool-use <ticket dir>, so this call is ALLOWED.`] };
}

function eventVerdict(stdin: string, event: string, ticketDirectory: string): HookResult {
  try {
    return event === "stop" ? stopVerdict(ticketDirectory, { ...stopPayload(stdin), paperwork: paperworkNow }) : toolEventVerdict(stdin, event, ticketDirectory);
  } catch (error) {
    return { code: 0, say: [`ticket:hook: could not read the ${event} payload (${errorLine(error)}), so it is ALLOWED.`] };
  }
}

function toolEventVerdict(stdin: string, event: string, ticketDirectory: string): HookResult {
  const payload = JSON.parse(stdin) as ToolPayload;
  const tool = String(payload.tool_name ?? "");
  return event === "post-tool-use" ? postToolVerdict(ticketDirectory, tool, payload) : preToolVerdict(ticketDirectory, tool, payload);
}

function preToolVerdict(ticketDirectory: string, tool: string, payload: ToolPayload): HookResult {
  const input = payload.tool_input ?? {};
  const folder = readFolderSettings(ticketDirectory);
  const resolved = resolvedInput(input);
  const released = releasedRefusal({ ticketDirectory, tool, input: resolved, cwd: cwdOf(payload), git: gitIn });
  if (released !== null) return withNotes(refuse(`refused, because ${released}`), folder.notes);
  const verdict = toolVerdict(tool, resolved, toolOptions(ticketDirectory, payload, folder));
  const reviewed = reviewedVerdict({ toolName: tool, input: resolved, ticketDir: ticketDirectory, cwd: cwdOf(payload), git: gitIn, verdict });
  const gated = tool === "Bash" && reviewed.code === 0 ? checkVerdict(input, payload.cwd) : reviewed;
  return withNotes(gated, folder.notes);
}

/** The folder a call is made in, when the payload's `cwd` names one. */
const cwdOf = ({ cwd }: ToolPayload): string | undefined => (typeof cwd === "string" ? cwd : undefined);

function readFolderSettings(ticketDirectory: string): FolderSettings {
  const machine = machineRefusals(ticketDirectory);
  const allowed = machineConnectors(ticketDirectory);
  const guarded = protectedFiles(ticketDirectory);
  const record = readOpenedRecord(ticketDirectory);
  const unreadable = record.problem === null ? undefined : `ticket:hook: ${record.problem}, so only the pull requests it did read may be marked ready by URL.`;
  const search = searchRootsIn(ticketDirectory);
  const heldPulls = readHeldPulls(ticketDirectory);
  return { held: { urls: heldUrls(heldPulls), problem: heldPulls.problem }, refusals: machine.refusals, connectors: allowed.connectors, hostPrograms: guarded.paths, searchRoots: search.roots, opened: record.pulls.map(({ url }) => url), notes: [machine.note, allowed.note, guarded.note, unreadable, search.note] };
}

function resolvedInput(input: Record<string, unknown>): Record<string, unknown> {
  return typeof input.file_path === "string" ? { ...input, file_path: resolveWritePath(input.file_path) } : input;
}

function toolOptions(ticketDirectory: string, payload: ToolPayload, folder: FolderSettings): ToolVerdictOptions {
  return {
    machine: folder.refusals, connectors: folder.connectors, approved: approvedPulls(ticketDirectory), publish: publishConnectors(ticketDirectory) ?? undefined,
    searchRoots: folder.searchRoots, held: folder.held, ready: existsSync(join(ticketDirectory, READY_FILE)), opened: folder.opened, hostPrograms: folder.hostPrograms, writer: existsSync(join(ticketDirectory, WRITER_FILE)),
    grants: writerGrants(ticketDirectory), ...createdRecord(ticketDirectory), ticketDir: ticketDirectory, cwd: cwdOf(payload),
    defaultBranch: () => defaultBranchOf((commandArguments) => gitIn(payload.cwd, commandArguments)),
  };
}

function withNotes(gated: HookResult, notes: readonly (string | undefined)[]): HookResult {
  const kept = notes.filter((note): note is string => note !== undefined);
  return kept.length === 0 ? gated : { ...gated, say: [...kept, ...gated.say] };
}

/** The keys and UUIDs the record in `ticketDirectory` holds of the tickets a new-ticket run created; `created` is unreadable when it cannot be read. */
function createdRecord(ticketDirectory: string): CreatedRecord {
  const made = readCreated(ticketDirectory);
  return { created: factOf(made?.map(({ identifier }) => identifier) ?? null, "the tickets this run created"), createdIds: made?.flatMap(({ id }) => (id === undefined || id === null ? [] : [id])) ?? [] };
}

/**
 * What a Stop payload gives the verdict: the transcript it names, where Claude Code writes the session, and the message the agent ended its turn with.
 * Each is left out when the payload does not carry it as a string the verdict can use.
 * @param stdin the Stop payload, as JSON text
 */
function stopPayload(stdin: string): StopFields {
  try {
    return stopFields(JSON.parse(stdin) as StopPayload | null);
  } catch {
    return {};
  }
}

function stopFields(payload: StopPayload | null): StopFields {
  const path = payload?.transcript_path;
  const message = payload?.last_assistant_message;
  return {
    ...(typeof path === "string" && path !== "" && { transcriptPath: path }),
    ...(typeof message === "string" && { lastMessage: message }),
  };
}

/**
 * The Stop verdict: allowed once the outcome file is there and passes the contract, refused with what to fix otherwise, up to
 * {@link MAX_STOP_REFUSALS} in a row. A worker that stops without an outcome file leaves the board with nothing to show. The count, not `stop_hook_active`, bounds the
 * refusals: the nbl-ui Stop gate lets the next stop through on that flag, so honouring it would let a worker end with no outcome.
 * A `working` outcome allows one stop, and only while the session has live background work to wake it
 * (`transcriptPath`); a later stop on the same file, by its time, is refused the same way, so a worker its background work woke says how the run stands now.
 * A grill run that ends its turn with no outcome is waiting for the person: that stop is allowed, and its question is recorded for the board. A `planned` outcome whose plan misses a blocker
 * pull request its brief listed is refused once, with the missing addresses, and so is one that claims a folder other tickets write into, with the narrower paths to use.
 * The board does not move the outcome while a stop reads it: the mark is removed when the stop ends.
 * @param ticketDirectory the run's ticket folder, which holds the outcome file
 * @param options what the stop reads and writes, and what its payload carries; every field is optional
 * @param options.exists whether a path is there
 * @param options.read the text of the file at a path
 * @param options.write writes text to a path
 * @param options.readOutcome the outcome file at a path, or null when there is none
 * @param options.planNames the names of the plan files in a plan folder, as the board takes them
 * @param options.pull the head and the description a pull request has now, or null when they cannot be read
 * @param options.paperwork what a pull request\'s paperwork is missing; absent, a stop asks nothing of it
 * @param options.transcriptPath the session's transcript, which may show live background work
 * @param options.lastMessage the message the agent ended its turn with
 */
export function stopVerdict(ticketDirectory: string, { exists = existsSync, read = (p: string) => readFileSync(p, "utf8"), write = (p: string, t: string) => writeFileSync(p, t),
  readOutcome = readOutcomeFile, planNames = planFileNames, pull = pullNowViaCommand, paperwork, transcriptPath, lastMessage }: StopOptions = {}): HookResult {
  const outcome = join(ticketDirectory, OUTCOME_FILE);
  const counter = join(ticketDirectory, STOP_COUNT_FILE);
  const io = markStopActive(ticketDirectory, { exists, read, write, planNames, pull, paperwork });
  try {
    return stopOutcome({ ticketDir: ticketDirectory, outcome, counter, io, readOutcome, lastMessage, transcriptPath });
  } finally {
    rmSync(join(ticketDirectory, STOP_ACTIVE_FILE), { force: true });
  }
}

/**
 * What the paperwork of the pull request at `url` is missing, read by `ticket:paperwork` under the run's own environment and waited for.
 * @param url the pull request's address
 * @param withinMs how long the read may take
 */
function paperworkNow(url: string, withinMs: number): PaperworkAnswer {
  try {
    return paperworkAnswerOf(execFileSync(process.execPath, [PAPERWORK_COMMAND, url], { encoding: "utf8", timeout: withinMs, stdio: ["ignore", "pipe", "pipe"] }));
  } catch (error) {
    return unreadOf(error);
  }
}

/**
 * The pull request's head and description through `ticket:pull-now`, which reads it through the enabled code host as the board does (A11-290): a call to GitHub belongs in `plugins/github/` (ADR 0012), so the hook asks the tool's own command and
 * never `gh`. Null when the command cannot say.
 * @param url the pull request's address
 */
function pullNowViaCommand(url: string): PullNow | null {
  try {
    const script = fileURLToPath(new URL("../commands/ticket-mode/pull-now-cli.ts", import.meta.url));
    return pullNowOf(execFileSync(process.execPath, [script, url], { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return null;
  }
}

function pullNowOf(out: string): PullNow | null {
  const { head, body } = JSON.parse(out) as PullNowReply;
  return typeof head === "string" ? { head, body: typeof body === "string" ? body : "" } : null;
}

/** `git` run with `commandArguments` in `cwd` (the tree the command runs in, else the hook's own), fed `input` and with `env` added, its output; throws when git cannot answer. */
function gitIn(cwd: unknown, commandArguments: string[], { input, env }: GitGiven = {}): string {
  return execFileSync("git", commandArguments, { encoding: "utf8", cwd: typeof cwd === "string" && cwd !== "" ? cwd : undefined, input, timeout: 10_000, maxBuffer: GIT_BUFFER, stdio: ["pipe", "pipe", "ignore"], env: sandboxGitEnvironment(env) });
}

/** The `check:changed` gate's verdict for a Bash call the others allowed (`check-gate.ts`) on the command in `input`, run in `cwd`: refused with its reason, or allowed, saying which pushes it could not check. */
function checkVerdict(input: Record<string, unknown>, cwd: unknown): HookResult {
  const { refusal, notes } = checkGate(String(input.command ?? ""), typeof cwd === "string" && cwd !== "" ? cwd : undefined);
  return refusal === null ? { code: 0, say: notes } : refuse(refusal);
}

/**
 * The PreToolUse verdict for one tool call. `machine` holds this machine's own Bash refusals, after the built-in ones, and `connectors` the
 * connector tool names it allows. `approved` names the pull requests a review run may mark ready, by URL: none for any other run. `publish`
 * holds the connector tool names a publish run may call as well, and is null for any other run, which may not announce a pull request. `ready` is
 * true for a run on a machine with `tickets.drafts: false`, which may open its pull request ready rather than as a draft. PURE.
 * @param toolName the tool that is called
 * @param input the tool's input
 * @param options what the verdict is asked for, each field optional
 */
export function toolVerdict(toolName: string, input: Record<string, unknown>, options: ToolVerdictOptions = {}): HookResult {
  if (toolName.startsWith("mcp__")) return mcpToolVerdict(toolName, input, options);
  if (toolName === "Skill") return skillVerdict(input, options);
  const wide = wideSearchVerdict(toolName, input, options);
  if (wide !== undefined) return wide;
  const keyed = KEY_READERS[toolName];
  if (keyed !== undefined && isKeyFile(String(input[keyed] ?? ""))) return refuse(BOARD_KEY_REFUSAL.why);
  if (FILE_TOOLS.has(toolName)) return fileVerdict(input, options);
  if (toolName !== "Bash") return ALLOW;
  return bashVerdict(input, options);
}

/** The refusal of a search by `toolName`, called with `input`, over too much of the host; undefined when there is none, or the options give no `searchRoots` to judge it and its `cwd` by. */
function wideSearchVerdict(toolName: string, input: Record<string, unknown>, { searchRoots, cwd }: ToolVerdictOptions): HookResult | undefined {
  const why = searchRoots === undefined ? undefined : wideSearchRefusal({ tool: toolName, input, cwd }, { roots: searchRoots });
  return why === undefined ? undefined : refuse(why);
}

/**
 * The verdict on the `mcp__` tool `toolName`, called with `input`: a board MCP tool is refused, a filing tool is the new-ticket run's to file with when `options` granted it, and the rest only the connectors `options` allows may call.
 * A renamed tool is judged under the name it stands for (HEY-285), and a refusal names the tool that was called.
 */
function mcpToolVerdict(toolName: string, input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  if (isBoardMcpTool(toolName)) return refuse(`${toolName} is refused: ${BOARD_MCP_WHY}`);
  const judged = judgedName(toolName, input, options.renamed ?? trackerRenamedTools());
  return "refusal" in judged ? refuse(judged.refusal) : mcpToolCallVerdict({ toolName, name: judged.name, input, options });
}

/**
 * Says what `result` says, and answers the code the hook ends with. Claude Code shows the model nothing an allowed call writes to stderr, so its context goes
 * to stdout in the shape a PreToolUse hook answers with.
 * @param result the verdict on one event
 */
export function sayResult(result: HookResult): number {
  if (result.say.length > 0) process.stderr.write(`${result.say.join("\n")}\n`);
  if (result.context !== undefined) process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: result.context } })}\n`);
  return result.code;
}

/** What was piped in. No stdin is an empty payload. */
export function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}
