#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:hook -- the Stop and PreToolUse hook every ticket-mode worker runs under: `ticket:hook stop|pre-tool-use <ticket dir>`
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { checkGate } from "./hook/check-gate.ts";
import { ciWaitRefusal } from "./hook/ci-wait.ts";
import { commandBaseRefusal, defaultBranchOf } from "./pull-opening/pr-base-rule.ts";
import { createdPullOf, createsPull, readOpenedRecord, recordOpenedPull, type OpenedPull } from "./pull-reading/opened-record.ts";
import { readCreated, createdTicketOf } from "./run-filing/writer.ts";
import { mayRun, readCommand } from "./shell-reading/unread-commands.ts";
import { zshSyntaxRefusal } from "./shell-reading/zsh-syntax.ts";
import { isBoardMcpTool } from "../mcp/tool-names.ts";
import { judgedName, standsFor } from "../plugins/renamed-tools.ts";
import { trackerRenamedTools } from "../plugins/registry.ts";
import type { TrackerWriting } from "../plugins/contracts/tracker.ts";
import { OPENED_FILE, OUTCOME_FILE, READY_FILE, STOP_ACTIVE_FILE, STOP_COUNT_FILE, WRITER_FILE } from "./worker-files/worker-files.ts";
import { BASH_REFUSALS, BOARD_FILINGS_ROUTE_REFUSAL, BOARD_HOST_ROUTE_REFUSAL, BOARD_KEY_REFUSAL, BOARD_PAIR_ROUTE_REFUSAL, BOARD_PULL_ROUTE_REFUSAL, BOARD_REPO_FILE_ROUTE_REFUSAL, BOARD_ROUTE_REFUSAL, BOARD_SETTINGS_ROUTE_REFUSAL, HOST_INSTALL_REFUSAL, KEY_READERS, boardFileWriteRefusal, isKeyFile, protectedWriteRefusal } from "./hook/bash-refusals.ts";
import { GH_OPEN, reviewedVerdict } from "./hook/pre-pr-review.ts";
import { ownReadyRefusal, readyRefusal } from "./hook/ready-refusals.ts";
import { FILE_TOOLS, fileVerdict, skillVerdict } from "./hook/tool-verdicts.ts";
import type { ToolVerdictOptions } from "./hook/tool-verdicts.types.ts";
import { mcpToolCallVerdict } from "./hook/mcp-tool-verdicts.ts";
import { appendCreated, trackerWritings, unreadCreation, writerGrants } from "./hook/created-tickets.ts";
import { approvedPulls, machineConnectors, machineRefusals, protectedFiles, publishConnectors, resolveWritePath } from "./hook/ticket-folder-settings.ts";
import { PAPERWORK_COMMAND, type PaperworkAnswer, paperworkAnswerOf, unreadOf } from "./paperwork/command-read.ts";
import { markStopActive, readOutcomeFile, stopOutcome } from "./hook/stop-run.ts";
import { planFileNames } from "./hook/plan-retry-stops.ts";
import { ALLOW, errLine, firstLine, refuse, refuses } from "./hook/refusal.ts";
import type { HookResult, Refusal } from "./hook/refusal.types.ts";
import type { StopOptions } from "./hook/stop-types.types.ts";
import type { PullNow } from "./pull-now-command.ts";

export type { HookResult } from "./hook/refusal.types.ts";
export type { OutcomeRead } from "./hook/stop-types.types.ts";
export { MAX_STOP_REFUSALS } from "./hook/stop-types.ts";
export { isHeldCommand, prReviewEvent, prReviewRefusal, prReviewSetting } from "./hook/pre-pr-review.ts";
export { publisherSkills } from "./hook/tool-verdicts.ts";
export { trackerWritings, writerGrants } from "./hook/created-tickets.ts";
export { approvedPulls, machineConnectors, machineRefusals, protectedFiles, publishConnectors, resolveWritePath } from "./hook/ticket-folder-settings.ts";
export { readOutcomeFile } from "./hook/stop-run.ts";

/**
 * `atomaut mcp` (A11-467) is the person's: it drives the board with their key. A run may not START it: the launcher (`atomaut mcp` or `agent-org mcp`, also behind `env`, a bare `NAME=value`, `exec`, `npx`, `pnpm exec`, `timeout` or `ssh <host>`),
 * `bin.ts mcp`, or its file run by node or tsx, each where a command begins (the start of a line, or after `;`, `&`, `|`, `(`, a backquote or `$(`). A command that only NAMES it (a commit message, a pull request title, a
 * grep of the README, `git add src/mcp/server.ts`) is let through. Nor may a run call its tools ({@link isBoardMcpTool}). The server also refuses to start under `ATOMAUT_TICKET`; these are the hook's two locks of three.
 */
const BOARD_MCP_WHY = "atomaut mcp acts with the person's board key, so a run never starts it or calls its tools";
const COMMAND_START = String.raw`(?:^|[;&|(\x60]|\$\()\s*`;
const WRAPPERS = String.raw`(?:(?:env(?:\s+(?:-u\s+\S+|-\S+|\w+=\S*))*|exec|nohup|command|time|npx|pnpm\s+exec|timeout\s+\S+|\w+=\S*)\s+)*`;
/**
 * The pattern for a run STARTING one command of the tool, where a command begins, behind a wrapper (`env`, a bare `NAME=value`, `timeout`, `ssh <host>` ...). PURE.
 * @param name The command's name as the launcher takes it, as a pattern source (`mcp`, `ticket:pair`).
 * @param programFile The file that runs the command when node, tsx or the shell starts it directly, as a pattern source.
 * @returns The pattern, which a command that only names the command or its file does not match.
 */
const startsCommand = (name: string, programFile: string): RegExp => {
  const launcher = String.raw`(?:ssh(?:\s+\S+)*?\s+)?(?:\S*\/)?(?:atomaut|agent-org)\s+${name}`;
  const nodeEntry = String.raw`(?:\S*\b(?:node|tsx)\s+(?:-\S+\s+)*)?\S*(?:\bbin\.ts\s+${name}|\b${programFile})`;
  return new RegExp(String.raw`${COMMAND_START}${WRAPPERS}(?:${launcher}|${nodeEntry})(?=$|[\s;&|)<>\x60])`, "m");
};
const BOARD_MCP_COMMAND_REFUSAL: Refusal = { pattern: startsCommand("mcp", String.raw`mcp\/server\.ts`), why: BOARD_MCP_WHY };
/**
 * `atomaut ticket:pair` (HEY-240) reads the board's key itself and prints a code that pairs a browser, or the worker terminal with `--terminal`, as the person. A run may not start it, by either launcher name or from its file, as
 * {@link BOARD_MCP_COMMAND_REFUSAL} says; a commit message or grep that only names it, and `ticket:pair-check`, are let through.
 */
const BOARD_PAIR_COMMAND_REFUSAL: Refusal = { pattern: startsCommand("ticket:pair", String.raw`pair-command\.ts`),
  why: "atomaut ticket:pair prints a code that pairs a browser as the person, so a run never starts it" };
/** What a run that needs a long-running process does instead of managing a service of the host's (HEY-261). */
const USE_TICKET_PROCESS = "For a long-running process of this ticket use `atomaut process start --name=<name> --limit=<time> -- <command>`, and `atomaut process list|log|restart|stop` for the ones it has";
/** The rest of one command, over lines a backslash joins. */
const SAME_COMMAND = String.raw`(?:\\\n|[^\n;&|])*`;
const SERVICE_VERBS = "start|stop|restart|try-restart|reload|reload-or-restart|try-reload-or-restart|enable|disable|kill|mask|unmask|isolate|set-property|edit";
/** What may stand before a command of a loop or a condition, and what detaches one. */
const SHELL_WORDS = String.raw`(?:(?:do|then|else|if|while|until|!|setsid)\s+)*`;
/**
 * A run may not manage the host's services: `systemctl` with a verb that changes one, and `systemd-run` but for a scope, which ends with its command, each where a command begins. A unit a run makes is one it may not stop, and nobody owns
 * it (HEY-261). Reads (`status`, `show`, `list-units`, `cat`) are let through. `atomaut process` calls systemd inside its own program, which this hook does not see.
 */
const HOST_SERVICE_REFUSAL: Refusal = {
  pattern: new RegExp(String.raw`${COMMAND_START}${SHELL_WORDS}${WRAPPERS}(?:sudo\s+(?:-\S+\s+)*)?(?:[^\s;&|]*\/)?(?:systemctl\b${SAME_COMMAND}\s(?:${SERVICE_VERBS})(?=$|[\s;&|)<>\x60])|systemd-run\b(?!\s+(?:--version|--help|-h)\b|${SAME_COMMAND}\s--scope\b))`, "m"),
  why: `the host's services are not a run's to manage. ${USE_TICKET_PROCESS}`,
};
/** Systemd's own commands, named anywhere in a command: a machine's refusal of one then says what to use instead. */
const NAMES_SYSTEMD = /\bsystemctl\b|\bsystemd-run\b/;
/** The machine's refusals `machine`, as they are said of `command`. PURE. */
const machineRefusalsOf = (machine: readonly Refusal[], command: string): readonly Refusal[] =>
  (NAMES_SYSTEMD.test(command) ? machine.map((refusal) => ({ ...refusal, why: `${refusal.why}. ${USE_TICKET_PROCESS}` })) : machine);

/** The events the hook answers: the Stop, PreToolUse and PostToolUse hooks a worker's settings name (`worker-files.ts`'s `workerSettings`). */
const HOOK_EVENTS: readonly string[] = ["stop", "pre-tool-use", "post-tool-use"];

/** What a tool-use payload carries: the tool that ran, its input, its answer, and the working directory it ran in. */
type ToolPayload = Readonly<{ tool_name?: string; tool_input?: Record<string, unknown>; tool_response?: unknown; cwd?: unknown }>;

/**
 * The hook's verdict on one event. A payload or a count it cannot read is allowed out loud, since a hook that refused on what it could not read would stop every worker.
 * @param stdin the event's payload, as JSON text
 * @param argv the event's name, then the ticket folder
 */
export function main(stdin: string, argv: string[]): HookResult {
  const [event, ticketDir] = argv;
  return HOOK_EVENTS.includes(String(event)) && ticketDir ? eventVerdict(stdin, String(event), ticketDir) : usageAllowed();
}

function usageAllowed(): HookResult {
  return { code: 0, say: [`ticket:hook: usage is ticket:hook stop|pre-tool-use|post-tool-use <ticket dir>, so this call is ALLOWED.`] };
}

function eventVerdict(stdin: string, event: string, ticketDir: string): HookResult {
  try {
    return event === "stop" ? stopVerdict(ticketDir, { ...stopPayload(stdin), paperwork: paperworkNow }) : toolEventVerdict(stdin, event, ticketDir);
  } catch (err) {
    return { code: 0, say: [`ticket:hook: could not read the ${event} payload (${errLine(err)}), so it is ALLOWED.`] };
  }
}

function toolEventVerdict(stdin: string, event: string, ticketDir: string): HookResult {
  const payload = JSON.parse(stdin) as ToolPayload;
  const tool = String(payload.tool_name ?? "");
  return event === "post-tool-use" ? postToolVerdict(ticketDir, tool, payload) : preToolVerdict(ticketDir, tool, payload);
}

type FolderSettings = Readonly<{ refusals: readonly Refusal[]; connectors: readonly RegExp[]; hostPrograms: readonly string[]; opened: readonly string[]; notes: readonly (string | undefined)[] }>;

function preToolVerdict(ticketDir: string, tool: string, payload: ToolPayload): HookResult {
  const input = payload.tool_input ?? {};
  const folder = readFolderSettings(ticketDir);
  const resolved = resolvedInput(input);
  const verdict = toolVerdict(tool, resolved, toolOptions(ticketDir, payload, folder));
  const reviewed = reviewedVerdict({ toolName: tool, input: resolved, ticketDir, verdict });
  const gated = reviewed.code === 0 && tool === "Bash" ? checkVerdict(input, payload.cwd) : reviewed;
  return withNotes(gated, folder.notes);
}

function readFolderSettings(ticketDir: string): FolderSettings {
  const machine = machineRefusals(ticketDir);
  const allowed = machineConnectors(ticketDir);
  const guarded = protectedFiles(ticketDir);
  const record = readOpenedRecord(ticketDir);
  const unreadable = record.problem === null ? undefined : `ticket:hook: ${record.problem}, so only the pull requests it did read may be marked ready by URL.`;
  return { refusals: machine.refusals, connectors: allowed.connectors, hostPrograms: guarded.paths, opened: record.pulls.map(({ url }) => url), notes: [machine.note, allowed.note, guarded.note, unreadable] };
}

function resolvedInput(input: Record<string, unknown>): Record<string, unknown> {
  return typeof input.file_path === "string" ? { ...input, file_path: resolveWritePath(input.file_path) } : input;
}

function toolOptions(ticketDir: string, payload: ToolPayload, folder: FolderSettings): ToolVerdictOptions {
  return {
    machine: folder.refusals, connectors: folder.connectors, approved: approvedPulls(ticketDir), publish: publishConnectors(ticketDir),
    ready: existsSync(join(ticketDir, READY_FILE)), opened: folder.opened, hostPrograms: folder.hostPrograms, writer: existsSync(join(ticketDir, WRITER_FILE)),
    grants: writerGrants(ticketDir), ...createdRecord(ticketDir), ticketDir, cwd: typeof payload.cwd === "string" ? payload.cwd : undefined,
    defaultBranch: () => defaultBranchOf((args) => gitIn(payload.cwd, args)),
  };
}

function withNotes(gated: HookResult, notes: readonly (string | undefined)[]): HookResult {
  const kept = notes.filter((note): note is string => note !== undefined);
  return kept.length === 0 ? gated : { ...gated, say: [...kept, ...gated.say] };
}

/** The keys and UUIDs the record in `ticketDir` holds of the tickets a new-ticket run created; `created` is null when it cannot be read. */
function createdRecord(ticketDir: string): Readonly<{ created: string[] | null; createdIds: string[] }> {
  const made = readCreated(ticketDir);
  return { created: made?.map(({ identifier }) => identifier) ?? null, createdIds: made?.flatMap(({ id }) => id ?? []) ?? [] };
}
/** The verdict on the `tool` call in `ticketDir` after it ran: what `payload` shows it created is recorded, and the opening it leaves is judged on that record. */
function postToolVerdict(ticketDir: string, tool: string, payload: ToolPayload): HookResult {
  const created = recordCreated({ ticketDir, toolName: tool, response: payload.tool_response });
  return created.code === 0 ? recordOpened({ ticketDir, toolName: tool, input: payload.tool_input ?? {}, response: payload.tool_response }) : created;
}

/**
 * What a Stop payload gives the verdict: the transcript it names, where Claude Code writes the session, and the message the agent ended its turn with.
 * Each is left out when the payload does not carry it as a string the verdict can use.
 * @param stdin the Stop payload, as JSON text
 */
function stopPayload(stdin: string): { transcriptPath?: string; lastMessage?: string } {
  try {
    return stopFields(JSON.parse(stdin) as { transcript_path?: unknown; last_assistant_message?: unknown } | null);
  } catch {
    return {};
  }
}

function stopFields(payload: { transcript_path?: unknown; last_assistant_message?: unknown } | null): { transcriptPath?: string; lastMessage?: string } {
  const path = payload?.transcript_path;
  const message = payload?.last_assistant_message;
  return {
    ...(typeof path === "string" && path !== "" ? { transcriptPath: path } : {}),
    ...(typeof message === "string" ? { lastMessage: message } : {}),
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
 * @param ticketDir the run's ticket folder, which holds the outcome file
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
export function stopVerdict(ticketDir: string, { exists = existsSync, read = (p: string) => readFileSync(p, "utf8"), write = (p: string, t: string) => writeFileSync(p, t),
  readOutcome = readOutcomeFile, planNames = planFileNames, pull = pullNowViaCommand, paperwork, transcriptPath, lastMessage }: StopOptions = {}): HookResult {
  const outcome = join(ticketDir, OUTCOME_FILE);
  const counter = join(ticketDir, STOP_COUNT_FILE);
  const io = markStopActive(ticketDir, { exists, read, write, planNames, pull, paperwork });
  try {
    return stopOutcome({ ticketDir, outcome, counter, io, readOutcome, lastMessage, transcriptPath });
  } finally {
    rmSync(join(ticketDir, STOP_ACTIVE_FILE), { force: true });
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
    return pullNowOf(execFileSync(process.execPath, [fileURLToPath(new URL("./pull-now-command.ts", import.meta.url)), url], { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return null;
  }
}

function pullNowOf(out: string): PullNow | null {
  const { head, body } = JSON.parse(out) as { head?: unknown; body?: unknown };
  return typeof head === "string" ? { head, body: typeof body === "string" ? body : "" } : null;
}

/** `git` run with `args` in `cwd` (the tree the command runs in, else the hook's own), its output; throws when git cannot answer. */
function gitIn(cwd: unknown, args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", cwd: typeof cwd === "string" && cwd !== "" ? cwd : undefined, timeout: 10_000, stdio: ["ignore", "pipe", "ignore"], env: sandboxGitEnv() });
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
  const keyed = KEY_READERS[toolName];
  if (keyed !== undefined && isKeyFile(String(input[keyed] ?? ""))) return refuse(BOARD_KEY_REFUSAL.why);
  if (FILE_TOOLS.has(toolName)) return fileVerdict(input, options);
  if (toolName !== "Bash") return ALLOW;
  return bashVerdict(input, options);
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
  const { machine = [], approved = [], ready = false, opened = [], hostPrograms = [], ticketDir, cwd } = options;
  const command = String(input.command ?? "");
  const early = bashEarlyRefusal(command, options);
  if (early !== null) return early;
  const hit = [...BASH_REFUSALS, HOST_INSTALL_REFUSAL, protectedWriteRefusal(hostPrograms), ready ? ownReadyRefusal(approved, opened) : readyRefusal(approved), boardFileWriteRefusal({ ticketDir, cwd }), BOARD_KEY_REFUSAL, BOARD_ROUTE_REFUSAL, BOARD_PULL_ROUTE_REFUSAL, BOARD_HOST_ROUTE_REFUSAL, BOARD_PAIR_ROUTE_REFUSAL, BOARD_PAIR_COMMAND_REFUSAL, BOARD_SETTINGS_ROUTE_REFUSAL, BOARD_REPO_FILE_ROUTE_REFUSAL, BOARD_FILINGS_ROUTE_REFUSAL, BOARD_MCP_COMMAND_REFUSAL, HOST_SERVICE_REFUSAL, ...machineRefusalsOf(machine, command)]
    .find(refuses(command));
  return hit ? refuse(`refused, because ${hit.why}: ${command.split("\n")[0].slice(0, 120)}`) : ALLOW;
}
/**
 * The refusal the Bash `command` earns before the refusal list, or null when it earns none: a `gh pr create` that is no draft, a `--base` off the default branch `options` names, and a command no one can attend to.
 * A worker does not wait on CI: the board watches the checks and the review and wakes the run on a red required check and on review feedback, so the run ends at its push.
 * @param command the Bash command
 * @param options the verdict's options, which say whether the run is ready-only and which default branch the repository has
 */
function bashEarlyRefusal(command: string, options: ToolVerdictOptions): HookResult | null {
  const { ready = false } = options;
  if (!ready && !/--draft\b/.test(command) && mayRun(command, readCommand(command), GH_OPEN)) return refuse("open the pull request as a draft: `gh pr create --draft`");
  const stacked = /(?:--base|-B)/.test(command) ? commandBaseRefusal(command, options.defaultBranch ?? (() => "main")) : null;
  if (stacked !== null) return refuse(stacked);
  const unattendable = ciWaitRefusal(command) ?? zshSyntaxRefusal(command);
  return unattendable === null ? null : refuse(`refused, because ${unattendable}: ${command.split("\n")[0].slice(0, 120)}`);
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
export function recordCreated(call: Readonly<{ ticketDir: string; toolName: string; response: unknown; writings?: readonly TrackerWriting[] }>): HookResult {
  const { ticketDir, toolName, response, writings = trackerWritings() } = call;
  const name = standsFor(toolName, trackerRenamedTools());
  const writing = writings.find(({ createTool }) => createTool === name);
  if (writing === undefined || !existsSync(join(ticketDir, WRITER_FILE))) return ALLOW;
  const ticket = createdTicketOf(response, writing.createdKey);
  const unwritten = appendCreated(ticketDir, ticket);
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
export function recordOpened(call: Readonly<{ ticketDir: string; toolName: string; input: Record<string, unknown>; response: unknown }>): HookResult {
  const { ticketDir, toolName, input, response } = call;
  return toolName === "Bash" ? recordBashOpening(ticketDir, String(input.command ?? ""), response) : ALLOW;
}

function recordBashOpening(ticketDir: string, command: string, response: unknown): HookResult {
  const pull = createdPullOf(command, response);
  if (pull === null) return createsPull(command) ? { code: 0, say: [UNREAD_ADDRESS] } : ALLOW;
  return recordPull(ticketDir, pull);
}

function recordPull(ticketDir: string, pull: OpenedPull): HookResult {
  try {
    recordOpenedPull(ticketDir, pull);
    return ALLOW;
  } catch (err) {
    return refuse(`${pull.url} was opened, but ${OPENED_FILE} cannot be written (${firstLine(err)}), so the board will not watch it: name it in your outcome`);
  }
}


if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) exitWith(main(readStdin(), process.argv.slice(2)));

function exitWith(result: HookResult): void {
  if (result.say.length > 0) process.stderr.write(`${result.say.join("\n")}\n`);
  process.exit(result.code);
}

function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // no stdin reads as an empty payload
    return "";
  }
}
