// @ts-check
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { factOf } from "../lib/unreadable.ts";
import { isBoardMcpTool } from "../mcp/tool-names.ts";
import { trackerRenamedTools } from "../plugins/registry.ts";
import { judgedName, standsFor } from "../plugins/renamed-tools.ts";
import type { CreatedRecord, FolderSettings, PullNowReply, RecordCreatedCall, RecordOpenedCall, StopFields, StopPayload, ToolPayload } from "./hook.types.ts";
import { BASH_REFUSALS, BOARD_FILINGS_ROUTE_REFUSAL, BOARD_HOST_ROUTE_REFUSAL, BOARD_KEY_REFUSAL, BOARD_PAIR_ROUTE_REFUSAL, BOARD_PULL_ROUTE_REFUSAL, BOARD_REPO_FILE_ROUTE_REFUSAL, BOARD_ROUTE_REFUSAL, BOARD_SETTINGS_ROUTE_REFUSAL, boardFileWriteRefusal, HOST_INSTALL_REFUSAL, isKeyFile, KEY_READERS, protectedWriteRefusal } from "./hook/bash-refusals.ts";
import { checkGate } from "./hook/check-gate.ts";
import { ciWaitRefusal } from "./hook/ci-wait.ts";
import { appendCreated, trackerWritings, unreadCreation, writerGrants } from "./hook/created-tickets.ts";
import { mcpToolCallVerdict } from "./hook/mcp-tool-verdicts.ts";
import { planFileNames } from "./hook/plan-retry-stops.ts";
import { GH_OPEN, reviewedVerdict } from "./hook/pre-pr-review.ts";
import { heldReadyRefusal, ownReadyRefusal, readyRefusal } from "./hook/ready-refusals.ts";
import { ALLOW, errorLine, firstLine, refuse, refuses } from "./hook/refusal.ts";
import type { HookResult, Refusal } from "./hook/refusal.types.ts";
import { releasedRefusal } from "./hook/released-files.ts";
import { markStopActive, readOutcomeFile, stopOutcome } from "./hook/stop-run.ts";
import type { StopOptions } from "./hook/stop-types.types.ts";
import { approvedPulls, machineConnectors, machineRefusals, protectedFiles, publishConnectors, resolveWritePath } from "./hook/ticket-folder-settings.ts";
import { FILE_TOOLS, fileVerdict, skillVerdict } from "./hook/tool-verdicts.ts";
import type { ToolVerdictOptions } from "./hook/tool-verdicts.types.ts";
import { PAPERWORK_COMMAND, paperworkAnswerOf, unreadOf } from "./paperwork/command-read.ts";
import type { PaperworkAnswer } from "./paperwork/command-read.types.ts";
import type { PullNow } from "./pull-now-command.types.ts";
import { heldUrls, readHeldPulls } from "./pull-opening/held-pulls.ts";
import { commandBaseRefusal, defaultBranchOf } from "./pull-opening/pr-base-rule.ts";
import { createdPullOf, doesCreatePull, readOpenedRecord, recordOpenedPull } from "./pull-reading/opened-record.ts";
import type { OpenedPull } from "./pull-reading/opened-record.types.ts";
import { createdTicketOf, readCreated } from "./run-filing/writer/created-tickets.ts";
import { canRun, readCommand } from "./shell-reading/unread-commands.ts";
import { zshSyntaxRefusal } from "./shell-reading/zsh-syntax.ts";
import { searchRootsIn } from "./wide-search/search-roots.ts";
import { wideSearchRefusal } from "./wide-search/wide-search.ts";
import { OPENED_FILE, OUTCOME_FILE, READY_FILE, STOP_ACTIVE_FILE, STOP_COUNT_FILE, WRITER_FILE } from "./worker-files/worker-files.ts";
export { trackerWritings, writerGrants } from "./hook/created-tickets.ts";
export { isHeldCommand, prReviewEvent, prReviewRefusal, prReviewSetting } from "./hook/pre-pr-review.ts";
export type { HookResult } from "./hook/refusal.types.ts";
export { readOutcomeFile } from "./hook/stop-run.ts";
export { MAX_STOP_REFUSALS } from "./hook/stop-types.ts";
export type { OutcomeRead } from "./hook/stop-types.types.ts";
export { approvedPulls, machineConnectors, machineRefusals, protectedFiles, publishConnectors, resolveWritePath } from "./hook/ticket-folder-settings.ts";
export { publisherSkills } from "./hook/tool-verdicts.ts";

/**
 * `atomaut mcp` (A11-467) is the person's: it drives the board with their key. A run may not START it: the launcher (`atomaut mcp` or `agent-org mcp`, also behind `env`, a bare `NAME=value`, `exec`, `npx`, `pnpm exec`, `timeout` or `ssh <host>`),
 * `bin.ts mcp`, or its file run by node or tsx, each where a command begins (the start of a line, or after `;`, `&`, `|`, `(`, a backquote or `$(`). A command that only NAMES it (a commit message, a pull request title, a
 * grep of the README, `git add src/mcp/server.ts`) is let through. Nor may a run call its tools ({@link isBoardMcpTool}). The server also refuses to start under `ATOMAUT_TICKET`; these are the hook's two locks of three.
 */
const BOARD_MCP_WHY = "atomaut mcp acts with the person's board key, so a run never starts it or calls its tools";
const COMMAND_START = String.raw`(?:^|[;&|(\x60]|\$\()\s*`;
/** One character of a word, an escaped one, or a quoted stretch, which may hold spaces. Unquoted, a word ends at `;`, `&` or `|`, so an option never swallows the next command. */
const QUOTABLE = String.raw`(?:"(?:\\[\s\S]|[^"\\])*"|'[^']*'|\\[\s\S]|[^\s"'\\;&|])`;
/**
 * The options of one wrapper, as a pattern source. A cluster ending in one of the letters `short`, or one of the `long` names, takes the next word; any other option stands alone. No option reads both ways: a value is never taken
 * for the program, and a long run of options cannot make the match try every split. PURE.
 */
const optionsTaking = (short: string, long = ""): string => {
  const longNames = long === "" ? "" : `|--(?:${long})`;
  const valued = String.raw`(?:-[^-\s${short}]*[${short}]${longNames})\s`;
  return String.raw`(?:\s+(?:${valued}\s*${QUOTABLE}+|(?!${valued})-${QUOTABLE}*))*`;
};
/** The directory a wrapper may be named by. No `=` and no leading `-`, so neither an assignment nor an option is also read as a wrapper: a word read both ways doubles the match's time. */
const BY_PATH = String.raw`(?:(?!-)[^\s;&|=]*\/)?`;
/** `env -S` is left out on purpose, though `shell-handoffs.ts` lists it: its value is the command that runs, so it must not be skipped. */
const ENV_WRAPPER = `env${optionsTaking("uCPa", "unset|chdir|argv0")}`;
/** The duration never starts with `-`, so an option's value is not taken for the program. */
const TIMEOUT_WRAPPER = String.raw`timeout${optionsTaking("ks", "kill-after|signal")}\s+(?!-)\S+`;
/** The wrappers known by name, each of which may also be named by its path. */
const NAMED_WRAPPER = [
  ENV_WRAPPER, TIMEOUT_WRAPPER, `time${optionsTaking("fo", "format|output")}`, `npx${optionsTaking("pw", "package|workspace|prefix|registry|cache|loglevel")}`, "nohup",
  `exec${optionsTaking("a")}`, String.raw`command(?:\s+-p)*`, String.raw`pnpm\s+exec`,
].join("|");
/** An assignment after `env` is this pattern's second branch: were it `env`'s too, a chain of them would split in exponentially many ways. */
const ONE_WRAPPER = String.raw`${BY_PATH}(?:${NAMED_WRAPPER})|\w+=\S*`;
const WRAPPERS = String.raw`(?:(?:${ONE_WRAPPER})\s+)*`;
/**
 * The pattern for a run STARTING one command of the tool, where a command begins, behind a wrapper (`env`, a bare `NAME=value`, `timeout`, `ssh <host>` ...). PURE.
 * @param name The command's name as the launcher takes it, as a pattern source (`mcp`, `ticket:pair`).
 * @param programFile The file that runs the command when node, tsx or the shell starts it directly, as a pattern source.
 * @returns The pattern, which a command that only names the command or its file does not match.
 */
const startsCommand = (name: string, programFile: string): RegExp => {
  const launcher = String.raw`(?:${BY_PATH}ssh(?:\s+\S+)*?\s+)?(?:\S*\/)?(?:atomaut|agent-org)\s+${name}`;
  const nodeEntry = String.raw`(?:\S*\b(?:node|tsx)\s+(?:-\S+\s+)*)?\S*(?:\bbin\.ts\s+${name}|\b${programFile})`;
  return new RegExp(String.raw`${COMMAND_START}${WRAPPERS}(?:${launcher}|${nodeEntry})(?=$|[\s;&|)<>\x60])`, "m");
};
const BOARD_MCP_COMMAND_REFUSAL: Refusal = { pattern: startsCommand("mcp", String.raw`mcp\/server(?:-cli)?\.ts`), why: BOARD_MCP_WHY };
/**
 * `atomaut ticket:pair` (HEY-240) reads the board's key itself and prints a code that pairs a browser, or the worker terminal with `--terminal`, as the person. A run may not start it, by either launcher name or from its file, as
 * {@link BOARD_MCP_COMMAND_REFUSAL} says; a commit message or grep that only names it, and `ticket:pair-check`, are let through.
 */
const BOARD_PAIR_COMMAND_REFUSAL: Refusal = { pattern: startsCommand("ticket:pair", String.raw`pair-(?:cli|command)\.ts`),
  why: "atomaut ticket:pair prints a code that pairs a browser as the person, so a run never starts it" };
/** What a run that needs a long-running process does instead of managing a service of the host's (HEY-261). */
const USE_TICKET_PROCESS = "For a long-running process of this ticket use `atomaut process start --name=<name> --limit=<time> -- <command>`, and `atomaut process list|log|restart|stop` for the ones it has";
/** The rest of one command, over lines a backslash joins. */
const SAME_COMMAND = String.raw`(?:\\\n|[^\n;&|])*`;
const SERVICE_VERBS = "start|stop|restart|try-restart|reload|reload-or-restart|try-reload-or-restart|enable|disable|kill|mask|unmask|isolate|set-property|edit";
/** What may stand before a command of a loop or a condition, and what detaches one. */
const SHELL_WORDS = String.raw`(?:(?:do|then|else|if|while|until|!|${BY_PATH}setsid)\s+)*`;
/**
 * A run may not manage the host's services: `systemctl` with a verb that changes one, and `systemd-run` but for a scope, which ends with its command, each where a command begins. A unit a run makes is one it may not stop, and nobody owns
 * it (HEY-261). Reads (`status`, `show`, `list-units`, `cat`) are let through. `atomaut process` calls systemd inside its own program, which this hook does not see.
 */
const HOST_SERVICE_REFUSAL: Refusal = {
  pattern: new RegExp(String.raw`${COMMAND_START}${SHELL_WORDS}${WRAPPERS}(?:${BY_PATH}sudo\s+(?:-\S+\s+)*)?(?:[^\s;&|]*\/)?(?:systemctl\b${SAME_COMMAND}\s(?:${SERVICE_VERBS})(?=$|[\s;&|)<>\x60])|systemd-run\b(?!\s+(?:--version|--help|-h)\b|${SAME_COMMAND}\s--scope\b))`, "m"),
  why: `the host's services are not a run's to manage. ${USE_TICKET_PROCESS}`,
};
/** Systemd's own commands, named anywhere in a command: a machine's refusal of one then says what to use instead. */
const NAMES_SYSTEMD = /\bsystemctl\b|\bsystemd-run\b/;
/** The machine's refusals `machine`, as they are said of `command`. PURE. */
const machineRefusalsOf = (machine: readonly Refusal[], command: string): readonly Refusal[] =>
  (NAMES_SYSTEMD.test(command) ? machine.map((refusal) => ({ ...refusal, why: `${refusal.why}. ${USE_TICKET_PROCESS}` })) : machine);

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
  const released = releasedRefusal({ ticketDirectory, tool, input: resolved, cwd: typeof payload.cwd === "string" ? payload.cwd : undefined, git: gitIn });
  if (released !== null) return withNotes(refuse(`refused, because ${released}`), folder.notes);
  const verdict = toolVerdict(tool, resolved, toolOptions(ticketDirectory, payload, folder));
  const reviewed = reviewedVerdict({ toolName: tool, input: resolved, ticketDir: ticketDirectory, verdict });
  const gated = tool === "Bash" && reviewed.code === 0 ? checkVerdict(input, payload.cwd) : reviewed;
  return withNotes(gated, folder.notes);
}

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
    grants: writerGrants(ticketDirectory), ...createdRecord(ticketDirectory), ticketDir: ticketDirectory, cwd: typeof payload.cwd === "string" ? payload.cwd : undefined,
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
/** The verdict on the `tool` call in `ticketDirectory` after it ran: what `payload` shows it created is recorded, and the opening it leaves is judged on that record. */
function postToolVerdict(ticketDirectory: string, tool: string, payload: ToolPayload): HookResult {
  const created = recordCreated({ ticketDir: ticketDirectory, toolName: tool, response: payload.tool_response });
  return created.code === 0 ? recordOpened({ ticketDir: ticketDirectory, toolName: tool, input: payload.tool_input ?? {}, response: payload.tool_response }) : created;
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

/** `git` run with `commandArguments` in `cwd` (the tree the command runs in, else the hook's own), its output; throws when git cannot answer. */
function gitIn(cwd: unknown, commandArguments: string[]): string {
  return execFileSync("git", commandArguments, { encoding: "utf8", cwd: typeof cwd === "string" && cwd !== "" ? cwd : undefined, timeout: 10_000, stdio: ["ignore", "pipe", "ignore"], env: sandboxGitEnvironment() });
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

/** The verdict on the Bash tool called with `input`: the command's early refusals first, then the machine's refusal list, `options`' own refusals among them. */
function bashVerdict(input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  const { machine = [], approved = [], ready = false, opened = [], held = { urls: [], problem: null }, hostPrograms = [], ticketDir: ticketDirectory, cwd } = options;
  const command = String(input.command ?? "");
  const early = bashEarlyRefusal(command, options);
  if (early !== null) return early;
  const hit = [...BASH_REFUSALS, HOST_INSTALL_REFUSAL, protectedWriteRefusal(hostPrograms), heldReadyRefusal(held.urls, held.problem), ready ? ownReadyRefusal(approved, opened) : readyRefusal(approved), boardFileWriteRefusal({ ticketDir: ticketDirectory, cwd }), BOARD_KEY_REFUSAL, BOARD_ROUTE_REFUSAL, BOARD_PULL_ROUTE_REFUSAL, BOARD_HOST_ROUTE_REFUSAL, BOARD_PAIR_ROUTE_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, BOARD_SETTINGS_ROUTE_REFUSAL, BOARD_REPO_FILE_ROUTE_REFUSAL, BOARD_FILINGS_ROUTE_REFUSAL, BOARD_MCP_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL, ...machineRefusalsOf(machine, command)]
    .find(refuses(command));
  return hit ? refuse(`refused, because ${hit.why}: ${command.split("\n", 1)[0].slice(0, 120)}`) : ALLOW;
}
/**
 * The refusal the Bash `command` earns before the refusal list, or null when it earns none: a `gh pr create` that is no draft, a `--base` off the default branch `options` names, and a command no one can attend to.
 * A worker does not wait on CI: the board watches the checks and the review and wakes the run on a red required check and on review feedback, so the run ends at its push.
 * @param command the Bash command
 * @param options the verdict's options, which say whether the run is ready-only and which default branch the repository has
 */
function bashEarlyRefusal(command: string, options: ToolVerdictOptions): HookResult | null {
  const { ready = false } = options;
  if (!ready && !/--draft\b/.test(command) && canRun(command, readCommand(command), GH_OPEN)) return refuse("open the pull request as a draft: run the brief's `pr:open create` command with `--draft`");
  const stacked = /(?:--base|-B)/.test(command) ? commandBaseRefusal(command, options.defaultBranch ?? (() => "main")) : null;
  if (stacked !== null) return refuse(stacked);
  const unattendable = ciWaitRefusal(command) ?? zshSyntaxRefusal(command);
  return unattendable === null ? null : refuse(`refused, because ${unattendable}: ${command.split("\n", 1)[0].slice(0, 120)}`);
}

/**
 * The PostToolUse verdict for a creation a new-ticket run made (A11-135). The ticket the tracker answered with is appended to the record beside the outcome
 * file, which the board checks the outcome's keys against and the PreToolUse hook counts. An answer with no key leaves a line that makes the record
 * unreadable, so no second ticket is filed (HEY-285), and is refused out loud with the answer's start; so is a record that cannot be written. A call that
 * is not a creation by a new-ticket run is ignored.
 * @param call what is recorded
 * @param call.ticketDir the run's ticket folder
 * @param call.toolName the tool that ran
 * @param call.response the tool's answer
 * @param call.writings the filing contracts of the trackers, the registry's by default
 */
export function recordCreated(call: RecordCreatedCall): HookResult {
  const { ticketDir: ticketDirectory, toolName, response, writings = trackerWritings() } = call;
  const name = standsFor(toolName, trackerRenamedTools());
  const writing = writings.find(({ createTool }) => createTool === name);
  if (writing === undefined || !existsSync(join(ticketDirectory, WRITER_FILE))) return ALLOW;
  const ticket = createdTicketOf(response, writing.createdKey);
  const unwritten = appendCreated(ticketDirectory, ticket);
  if (unwritten !== null) return refuse(unwritten);
  return ticket === null ? refuse(unreadCreation(response)) : ALLOW;
}

/** What the hook says when a command that creates a pull request printed no line holding only an address (A11-550): the board watches only an address it read. */
const UNREAD_ADDRESS = "ticket:hook: a command that creates a pull request ran, but its address is not on a line of its own in what it printed (it may have failed, or its output may have been cut short), so the board does not watch one it opened: name it in your outcome";
/**
 * The PostToolUse verdict for a Bash command that opened a pull request (A11-358): the address it printed is appended to the record beside the outcome file, which the board reads so the pull request is the run's and is watched, and which lets a
 * `drafts: false` run mark it ready by that address. A command that opens none is ignored. A record that cannot be written is said out loud, since the board would not watch a pull request it does not know of; the call itself is not undone.
 * @param call what is recorded
 * @param call.ticketDir the run's ticket folder
 * @param call.toolName the tool that ran
 * @param call.input the tool's input
 * @param call.response the tool's answer
 */
export function recordOpened(call: RecordOpenedCall): HookResult {
  const { ticketDir: ticketDirectory, toolName, input, response } = call;
  return toolName === "Bash" ? recordBashOpening(ticketDirectory, String(input.command ?? ""), response) : ALLOW;
}

function recordBashOpening(ticketDirectory: string, command: string, response: unknown): HookResult {
  const pull = createdPullOf(command, response);
  if (pull === null) return doesCreatePull(command) ? { code: 0, say: [UNREAD_ADDRESS] } : ALLOW;
  return recordPull(ticketDirectory, pull);
}

function recordPull(ticketDirectory: string, pull: OpenedPull): HookResult {
  try {
    recordOpenedPull(ticketDirectory, pull);
    return ALLOW;
  } catch (error) {
    return refuse(`${pull.url} was opened, but ${OPENED_FILE} cannot be written (${firstLine(error)}), so the board will not watch it: name it in your outcome`);
  }
}

export function exitWith(result: HookResult): void {
  if (result.say.length > 0) process.stderr.write(`${result.say.join("\n")}\n`);
  process.exit(result.code);
}

/** What was piped in. No stdin is an empty payload. */
export function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}
