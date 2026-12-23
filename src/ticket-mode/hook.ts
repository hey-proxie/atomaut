#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:hook -- the Stop and PreToolUse hook every ticket-mode worker runs under: `ticket:hook stop|pre-tool-use <ticket dir>`
import { execFileSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { escapeRegExp } from "../lib/escape-regexp.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { commandBaseRefusal, defaultBranchOf } from "./pr-base-rule.ts";
import { escalationItem, escalationList, offListRefusal, questionEscalation } from "./escalation.ts";
import type { PullNow } from "./pull-now-command.ts";
import { bodyHash } from "./standoff-body-hash.ts";
import { decisionsStop } from "./decisions-stop.ts";
import { DECISIONS_ROUND_FILE } from "./decisions-files.ts";
import { parseStandoffDecision } from "./standoff-decision.ts";
import { STANDOFF_DECISION_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "./standoff-files.ts";
import { CAP_DECISION_FILE, CAP_PLANNER_FILE } from "./cap-files.ts";
import { CYCLE_DECISION_FILE, CYCLE_PLANNER_FILE } from "./cycle-files.ts";
import { parseCycleDecision, parseCycleMark, relationsWords } from "./cycle-decision.ts";
import { parseCapDecision } from "./cap-decision.ts";
import type { TrackerWriting } from "../plugins/contracts/tracker.ts";
import { type RenamedTools, inputValues, judgedName, standsFor } from "../plugins/renamed-tools.ts";
import { defaultCatalog, trackerRenamedTools } from "../plugins/registry.ts";
import { lastAssistantText, liveBackgroundWork, liveCount } from "./background-work.ts";
import { findingsMiss, parseFindingsGiven, retryAsk } from "./blocker-findings-check.ts";
import { type Order, parseOrder } from "./batch-order.ts";
import { boardKeyPath } from "./board-key.ts";
import { isBoardMcpTool } from "../mcp/tool-names.ts";
import type { Wait } from "./wait-on/wait-types.ts";
import { checkOutcome, isStale } from "./outcome.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, claimsRetryAsk, folderClaimMisses, otherTicketFolders, parseClaimsGiven, planClaimPaths, siblingClaims } from "./path-claims.ts";
import type { OtherTicketFolder } from "./board-view/other-ticket-folder.ts";
import { PLAN_FILE_BYTES } from "./pool-outcome.ts";
import { checkGate } from "./check-gate.ts";
import { ciWaitRefusal } from "./ci-wait.ts";
import { mayWriteBoardFile, namesPattern, type RunPlace } from "./board-file-writes.ts";
import { COMMIT_SUBCOMMANDS, gitSubcommands, readyCallsOf, type ReadyCall } from "./git-commands.ts";
import { mayRun, readCommand, type Held, type Reading } from "./unread-commands.ts";
import { zshSyntaxRefusal } from "./zsh-syntax.ts";
import type { DenyRule } from "./settings.ts";
import { ASKED_FILE, CONNECTORS_FILE, DENY_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, OUTCOME_FILE, PROTECTED_FILE, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, OPENED_FILE, PUBLISH_FILE, READY_FILE, REVIEW_FILE,
  ORDER_FILE, PLAN_DIR, QUESTION_FILE, STALE_OUTCOME_FILE, STOP_ACTIVE_FILE, STOP_COUNT_FILE, TALK_FILE, WAITING_FILE, WORKING_STOP_FILE, WRITER_FILE, defaultBinDir, protectedPaths } from "./worker-files.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE } from "./local-review-record.ts";
import { AGENT_REQUESTS_FILE } from "./board-filing/agent-requests.ts";
import { HELD_FILE } from "./board-filing/held.ts";
import { FILING_LEDGER_FILE } from "./board-filing/ledger.ts";
import { MARKS_FILE } from "./board-filing/marks.ts";
import { IDLE_FILL_FILE } from "./idle-fill/ledger.ts";
import { OPERATOR_LEDGER_FILE } from "./operator/ledger.ts";
import { MOVED_TICKETS_FILE } from "./repo-holds/move-record.ts";
import { FILING_FILE } from "./run-filing/file.ts";
import { attachmentProblem } from "./run-filing/tickets.ts";
import { CREATED_FILE, MAX_CREATED, UNREAD_CREATION_LINE, createdLine, createdTicketOf, parseWriterOutcome, readCreated, type CreatedTicket } from "./writer.ts";
import { createdPullOf, createsPull, readOpenedRecord, recordOpenedPull } from "./opened-record.ts";
import type { WriterMode } from "./queue/queue-entries-and-outcomes.ts";

/** The result of a hook call: exit code 2 refuses the call, and `say` is what Claude Code hands back to the model on stderr. */
export type HookResult = Readonly<{ code: 0 | 2; say: readonly string[] }>;

export const MAX_STOP_REFUSALS = 2;

const ALLOW: HookResult = { code: 0, say: [] };
const refuse = (reason: string): HookResult => ({ code: 2, say: [`ticket-mode: ${reason}`] });

/** What a `working` outcome is refused with when the session has no live background work to wake it (A11-85). */
const NOTHING_WAKES = "nothing is running that will wake you; wait in the foreground or arm a Monitor on the process (its PID or its log)";

/** A refusal of a Bash command: by `holds` when it has one, and else by its `pattern` ({@link refuses}). */
type Refusal = Readonly<{ pattern: RegExp; why: string; readsCalls?: true; holds?: (command: string, reading: Reading) => boolean }>;

/**
 * Each command a ticket-mode worker may not run, and why, matched against the Bash tool's whole command line. A worker ends at its draft pull request, so merging,
 * reviewing and the other commands here are the person's. A run's pull request never joins a stack, since GitHub will not auto-merge a stacked pull request.
 */
const BASH_REFUSALS: readonly Refusal[] = [
  { pattern: /\bgh\s+pr\s+(merge|review)\b/, why: "merging and reviewing are the person's" },
  { pattern: /--add-reviewer\b|--reviewer\b/, why: "requesting a review is the person's" },
  { pattern: /\bgh\s+workflow\s+run\b/, why: "running a workflow is the person's" },
  { pattern: /\bgit\s+push\b[^\n;&|]*(\s--force(-with-lease)?\b|\s-f\b|\s\+\S)/, why: "a force push rewrites what someone may have read" },
  { pattern: /\bassumego\b/, why: "it prints credentials into the session" },
  { pattern: /\bgh\s+stack\b|\bgh\s+extension\s+exec\s+stack\b|\bgh-stack\b/,
    why: "a run's pull request is based on the default branch, and a stack is never opened: GitHub will not auto-merge a stacked pull request (HEY-184)" },
];


/** The end of a `gh pr ready` that names no pull request: only white space follows it up to the end of the command or the next one. */
const NO_ARGUMENT = "(?!\\s*(?:$|[\\n;&|]))";

/**
 * The review, publish, writer and ready marks are the board's: a worker that wrote one would lift a refusal. So are a grill run's question and its moved
 * outcome: a worker that wrote them would answer its own question (A11-129). The record of a new-ticket run's created tickets is the hook's own, so
 * a run could not write in a key it did not create (A11-135). The stale mark and the stop hook's own file are the board's too (A11-152): a worker that
 * wrote the first could refuse its own outcome, and one that wrote the second could hold the board off its question. A planning run's list of the pull requests its plan must name and the mark of
 * its one automatic retry are the board's (A11-207): a planner that wrote the first could lift its own check, and one that wrote the second could skip the retry. The same goes for the list of paths other
 * tickets hold and the mark of the retry made for a folder claim (A11-212). The local review's mark and its record are the pool's and `ticket:review-local`'s (A11-440): a worker that wrote either could lift `pr:open`'s check. The filing ledger is the board's (A11-554): a worker that wrote it could lift its own findings' dedupe and spend the day's cap. So are the held filings and the person's marks on them (HEY-160): a worker that wrote either could release its own finding past the cap, or dismiss another's.
 */
const BOARD_FILES: readonly string[] = [REVIEW_FILE, PUBLISH_FILE, WRITER_FILE, READY_FILE, OPENED_FILE, WAITING_FILE, ASKED_FILE, CREATED_FILE, STALE_OUTCOME_FILE, STOP_ACTIVE_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, TALK_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE, CAP_PLANNER_FILE, CYCLE_PLANNER_FILE, FILING_FILE, DECISIONS_ROUND_FILE, LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE, FILING_LEDGER_FILE, HELD_FILE, MARKS_FILE, AGENT_REQUESTS_FILE, IDLE_FILL_FILE, OPERATOR_LEDGER_FILE, MOVED_TICKETS_FILE];
const MARK_REFUSAL: Refusal = { pattern: namesPattern(BOARD_FILES),
  why: `${BOARD_FILES.join(", ")} are the board's to write; a command may read or mention them, and an edit script that is refused can be done with the Edit tool` };

/** {@link MARK_REFUSAL} of a Bash command run at `place`: a write is refused, and a mention is not (`board-file-writes.ts`). */
const boardFileWriteRefusal = (place: RunPlace): Refusal => ({ ...MARK_REFUSAL, holds: (command, { sure }) => mayWriteBoardFile(command, { files: BOARD_FILES, sure, place }) });

/**
 * The board's key and its queue actions are a person's (A11-250). The server's one boundary is the key, and a run is the same Unix user as the file that holds it: a run that read the key could call the answer route
 * and write a decision into its own ticket, which only a person's answer may do. So no run names the key's file in a command or opens it with a file tool, and none names a queue action route (`/api/queue/<key>/<verb>`) or a tracker write route (`/api/tracker/...`, A11-476: a run never calls these routes, and the board files a worker's findings for it from `found-on-path.json`, A11-554; A11-507 adds `unlink`, HEY-138 `move`). The read of a ticket's text (`/api/tracker/<KEY>/text`, A11-507) writes nothing and is let through.
 */
const KEY_FILE = basename(boardKeyPath(""));
const BOARD_KEY_REFUSAL: Refusal = { pattern: new RegExp(`(?<![\\w.-])${escapeRegExp(KEY_FILE)}(?![\\w.-])`),
  why: `the board's key (${KEY_FILE}) is the person's: a run may not name it, and the board's API answers only to it` };
const BOARD_ROUTE_REFUSAL: Refusal = { pattern: /\/api\/queue\/[^\s/'"]+\/[a-z-]+|\/api\/tracker\/(?:tickets\b|[^\s/'"]+\/(?:comment|state|link|unlink|move)\b)/,
  why: "the board's queue actions and tracker writes are the person's, and the answer and decision routes alone write a ticket's Decisions" };
/** The board's pull request routes (A11-477, A11-506, HEY-5): a run never reads a pull request through the person's key, nor closes, arms or reviews one. Only these paths, so a repository's own `api/pulls/` files are let through. */
const BOARD_PULL_ROUTE_REFUSAL: Refusal = { pattern: /\/api\/pulls\/(?:record|close|arm|rerun|rebase|review)(?=[?#'"\s\\]|$)/, why: "the board's pull request routes are the person's: a run never closes, arms, reruns, rebases or reviews a pull request through the board" };
/** A board route path of `routes` (an alternation), called at an address as {@link BOARD_HOST_ROUTE_REFUSAL} says. PURE. */
const calledRoute = (routes: string): RegExp => new RegExp(`(?::\\d+|:\\$\\{?\\w+\\}?|localhost|127\\.0\\.0\\.1)\\/api\\/(?:${routes})(?=[?#'"\\s\\\\]|$)`);
/**
 * The board's log, host, pane and monitoring errors routes (A11-478, A11-479, HEY-289; a run reads the errors with `atomaut errors`): read only, but every route in `mcp-routes.ts` is the person's. Only these paths called at an address, after a port (`:4747`, `:$PORT`, `:${PORT}`) or
 * `localhost`/`127.0.0.1`, and ended by a query, a quote, a space or the line's end: a repository's own `api/host.ts`, `api/pane.ts` or `api/board-log/` files, and a commit message, grep or folder that names the path, are let through.
 */
const BOARD_HOST_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("board-log|host|pane|monitoring\\/errors"),
  why: "the board's log, host and pane routes are the person's: a run reads the board through its own brief, never through the person's key, and the monitoring store's errors with `atomaut errors`" };
/**
 * The page's address on the board and the page's pairing code (A11-480), called at an address as above: a code pairs a browser as the person, and only the key's holder mints one. A repository's own `api/pair-code.ts`
 * and a commit message that names either path are let through. `BOARD_KEY_REFUSAL` already keeps the key from a run; this refuses the call itself.
 */
const BOARD_PAIR_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("page-address|pair-code"),
  why: "the board's page address and pairing code routes are the person's: a code pairs a browser as the person, and only they mint one" };
/**
 * A host setting's read and set and the host's doctor (A11-504), called at an address as above: the settings name the host's key paths and a set rewrites `host.json`, so they are the person's. A repository's own
 * `api/doctor.ts` or `api/settings/` files, and a commit message that names a path, are let through.
 */
const BOARD_SETTINGS_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("settings/(?:keys|set)|doctor"),
  why: "the board's setting and doctor routes are the person's: a run never reads or changes the host's settings through the person's key" };
/**
 * A repository's file read through the board (A11-505), called at an address as above: it reads as the workers' GitHub identity with the person's key, so it is the person's. A run reads its own checkout. A repository's own
 * `api/repo-file.ts` and a commit message that names the path are let through.
 */
const BOARD_REPO_FILE_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("repo-file"),
  why: "the board's repository file route is the person's: a run reads its own checkout, never a repository through the person's key" };
/**
 * The held filings' routes (HEY-160), called at an address as above: a release files a finding past the daily cap and a dismissal drops one, so they are the person's, and a run reads the findings it wrote from its own folder. A repository's
 * own `api/filings.ts` and a commit message that names a path are let through.
 */
const BOARD_FILINGS_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("filings(?:\\/(?:release|dismiss|merge))?"),
  why: "the board's held filings routes are the person's: a run never lists, releases, dismisses or merges them, and the board files its findings for it" };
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
/** The tools that open a file by its path, and the input that names it: a run may not open the board's key with any of them. */
const KEY_READERS: Readonly<Record<string, string>> = { Read: "file_path", Grep: "path", Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };
/** Whether `path` is the board's key file. PURE. */
const namesKeyFile = (path: string): boolean => basename(path) === KEY_FILE;

/**
 * The connector tools a new-ticket run may call: the reads only, by name (`get`, `list`, `search`, `extract`, `read`, `find`, `fetch`). A run that
 * writes the tracker would make a ticket the person has not approved, so the name is the check, whatever `tickets.connectors` allows. PURE.
 */
const READ_ONLY_CONNECTOR = /^mcp__[\w-]+__(get|list|search|extract|read|find|fetch)_/;
/**
 * The pre-PR review's files, the hook's log and the pool's copy of the setting. Only the gate refuses them, and only when the setting is named, so a machine
 * without it is unchanged (A11-86).
 */
const PR_REVIEW_FILE_REFUSAL: Refusal = { pattern: new RegExp(`\\b(?:${[PR_REVIEW_FILE, PR_REVIEW_LOG_FILE].map(escapeRegExp).join("|")})\\b`),
  why: `${PR_REVIEW_FILE} and ${PR_REVIEW_LOG_FILE} are the pool's and the hook's: a worker may not write them, nor name them in a command` };
/**
 * What each tracker plugin of the registry declares a new-ticket run files with (`TrackerWriting`, tracker contract 1.1): read from the plugins' manifests and not from their
 * code, because this hook is a process started for every tool call and must not import a plugin to answer one. Every plugin's, not the enabled one's: a tool that files a ticket in
 * any known tracker is refused to a build worker, whichever tracker the host runs.
 * @param catalog the plugin registry to read, the default one when absent
 */
export const trackerWritings = (catalog = defaultCatalog()): readonly TrackerWriting[] => catalog.plugins.flatMap(({ concern, tooling }) => (concern === "tracker" && tooling.writer !== undefined ? [tooling.writer] : []));

/**
 * The tools a new-ticket run may be granted: each tracker's create tool and attach tools.
 * @param writings the filing contracts of the trackers
 */
const grantable = (writings: readonly TrackerWriting[]): string[] => writings.flatMap(({ createTool, attachTools }) => [createTool, ...attachTools]);

/**
 * The refusal of a filing tool a worker calls. The tracker tools that file a ticket or attach to one are a new-ticket run's alone: a build worker is refused each by name,
 * whatever `tickets.connectors` allows.
 * @param label the tracker's name, as the refusal shows it
 */
const filingRefusal = (label: string): string => `workers file no tickets (${label} is read and comment only for them); to file one, use New ticket on the board`;
const FILE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** The commands that install the host's programs, which write its `gh` wrapper and launcher: the host's to run (A11-84). */
const HOST_INSTALL_REFUSAL: Refusal = { pattern: /(?:\b(?:pnpm|atomaut)\s+(?:run\s+)?|^\s*)host:install\b|\bhost:check\b[^\n;&|]*--install\b|\bhost-units\.ts\b[^\n;&|]*--install\b|\bhost(?:Identity|Units)Install\s*\(/,
  why: "installing the host's programs is the host's: `host:install` writes its gh wrapper and launcher" };

/**
 * The Claude Code skills the catalog's PUBLISHER plugins declare (`tooling.skills`), read as data: the hook is a process started for every tool call, and must not import a plugin to answer one.
 * Announcing a pull request is the person's, so no run but a publish run (the one a person's Publish started) may run one of them, whichever publisher is enabled or whether any is (A11-161).
 * @param catalog the plugin registry to read, the default one when absent
 */
export const publisherSkills = (catalog = defaultCatalog()): readonly string[] => catalog.plugins.flatMap(({ concern, tooling }) => (concern === "publisher" ? tooling.skills : []));

/** The calls that open a pull request or push: as `commandsRun` lists them, and as a command the reader cannot follow names them (`git`'s options may stand before `push`). */
const HELD_CALLS: ReadonlySet<string> = new Set(["git push", "gh pr create", "pr:open create"]);
const PUSH_OR_OPEN: Held = { call: (call) => HELD_CALLS.has(call), text: /\bgit(?:\s+-[Cc]\s+\S+|\s+-[\w-]+(?:=\S+)?)*\s+push\b|\bgh\s+pr\s+create\b|\bpr:open\s+create\b/ };
/** What the draft rule holds: a pull request opened by `gh`. */
const GH_OPEN: Held = { call: (call) => call === "gh pr create", text: /\bgh\s+pr\s+create\b/ };

const firstLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0];

/** An outcome file as a stop read it: its text and its time in ms, from the one read. */
export type OutcomeRead = Readonly<{ text: string; mtime: number }>;

/** The filesystem a stop reads and writes, passed as one value so the helpers below take at most two arguments. */
type StopIo = Readonly<{
  exists: (path: string) => boolean; read: (path: string) => string; write: (path: string, text: string) => void;
  /** The names of the plan files in a plan folder, as the board takes them. */
  planNames: (planDir: string) => string[];
  /** The head and the description a pull request has now, or null when they could not be read (A11-290). */
  pull: (url: string) => PullNow | null;
}>;

/** The outcome file a stop is judged on, the stamp a `working` one leaves beside it, the transcript that may wake it, and the mode of the new-ticket run it is, whose outcomes are the writer's (A11-267), or null for a ticket run. */
type StopSubject = Readonly<{ outcome: string; stamp: string; transcriptPath: string | undefined; writer: WriterMode | null }>;

/** A stop's judgment: allowed (`verdict`), or refused with what to ask (`ask`) and the words the count limit uses for it (`stuck`). */
type Judgment = Readonly<{ verdict: HookResult } | { ask: string; stuck: string }>;

/** What a stop's judgment is asked for: the ticket's directory and the outcome file's path, the outcome the stop found, the io the stop reads and writes with, and the message and transcript path the payload carries. */
type StopAsk = Readonly<{ ticketDir: string; outcome: string; found: OutcomeRead | null; io: StopIo; lastMessage: string | undefined; transcriptPath: string | undefined; read: (path: string) => string }>;

/**
 * Whether the run's stops are exempt from the escalation list (A11-257): a Talk session, which has a person in its terminal, a new-ticket run, whose grill waits for a person and whose `needs-human` reports a failure, and a
 * publish run, whose `needs-human` reports a failure too. The board leaves a mark for each beside the outcome file.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
const exemptFromEscalation = (ticketDir: string, io: StopIo): boolean => [TALK_FILE, WRITER_FILE, PUBLISH_FILE].some((file) => io.exists(join(ticketDir, file)));

/** The `QUESTION.md` files that name no item of the list, as the ticket's key and the file's path; or `unread`, why the run's list of plan folders could not be read, which is not "no question". */
type OffListQuestions = Readonly<{ found: readonly { key: string; path: string }[] } | { unread: string }>;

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
  if (!HOOK_EVENTS.includes(String(event)) || !ticketDir) {
    return { code: 0, say: [`ticket:hook: usage is ticket:hook stop|pre-tool-use|post-tool-use <ticket dir>, so this call is ALLOWED.`] };
  }
  try {
    if (event === "stop") return stopVerdict(ticketDir, stopPayload(stdin));
    const payload = JSON.parse(stdin) as ToolPayload;
    const tool = String(payload.tool_name ?? "");
    if (event === "post-tool-use") return postToolVerdict(ticketDir, tool, payload);
    const input = payload.tool_input ?? {};
    const { refusals, note } = machineRefusals(ticketDir);
    const allowed = machineConnectors(ticketDir);
    const guarded = protectedFiles(ticketDir);
    const record = readOpenedRecord(ticketDir);
    const resolved = typeof input.file_path === "string" ? { ...input, file_path: resolveWritePath(input.file_path) } : input;
    const verdict = toolVerdict(tool, resolved, {
      machine: refusals, connectors: allowed.connectors, approved: approvedPulls(ticketDir), publish: publishConnectors(ticketDir),
      ready: existsSync(join(ticketDir, READY_FILE)), opened: record.pulls.map(({ url }) => url), hostPrograms: guarded.paths, writer: existsSync(join(ticketDir, WRITER_FILE)),
      grants: writerGrants(ticketDir), ...createdRecord(ticketDir), ticketDir, cwd: typeof payload.cwd === "string" ? payload.cwd : undefined, defaultBranch: () => defaultBranchOf((args) => gitIn(payload.cwd, args)),
    });
    const review = prReviewSetting(ticketDir);
    const reviewed = verdict.code === 0 ? prReviewVerdict(tool, resolved, ticketDir, review) : verdict;
    const gated = reviewed.code === 0 && tool === "Bash" ? checkVerdict(input, payload.cwd) : reviewed;
    const unreadable = record.problem === null ? undefined : `ticket:hook: ${record.problem}, so only the pull requests it did read may be marked ready by URL.`;
    const notes = [note, allowed.note, guarded.note, unreadable].filter((n): n is string => n !== undefined);
    return notes.length === 0 ? gated : { ...gated, say: [...notes, ...gated.say] };
  } catch (err) {
    return { code: 0, say: [`ticket:hook: could not read the ${event} payload (${errLine(err)}), so it is ALLOWED.`] };
  }
}

/** The keys and UUIDs the record in `ticketDir` holds of the tickets a new-ticket run created; `created` is null when it cannot be read. */
function createdRecord(ticketDir: string): Readonly<{ created: string[] | null; createdIds: string[] }> {
  const made = readCreated(ticketDir);
  return { created: made?.map(({ identifier }) => identifier) ?? null, createdIds: made?.flatMap(({ id }) => id ?? []) ?? [] };
}

/** The verdict on the `tool` call in `ticketDir` after it ran: what `payload` shows it created is recorded, and the opening it leaves is judged on that record. */
function postToolVerdict(ticketDir: string, tool: string, payload: ToolPayload): HookResult {
  const created = recordCreated(ticketDir, tool, payload.tool_response);
  return created.code === 0 ? recordOpened(ticketDir, tool, payload.tool_input ?? {}, payload.tool_response) : created;
}

/** The first line of what `err` says, as the message of a read that could not be made names it. */
function errLine(err: unknown): string {
  return String((err as Error)?.message ?? err).split("\n")[0];
}

/**
 * What a Stop payload gives the verdict: the transcript it names, where Claude Code writes the session, and the message the agent ended its turn with.
 * Each is left out when the payload does not carry it as a string the verdict can use.
 * @param stdin the Stop payload, as JSON text
 */
function stopPayload(stdin: string): { transcriptPath?: string; lastMessage?: string } {
  try {
    const payload = JSON.parse(stdin) as { transcript_path?: unknown; last_assistant_message?: unknown } | null;
    const path = payload?.transcript_path;
    const message = payload?.last_assistant_message;
    return {
      ...(typeof path === "string" && path !== "" ? { transcriptPath: path } : {}),
      ...(typeof message === "string" ? { lastMessage: message } : {}),
    };
  } catch {
    return {};
  }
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
 * @param options.transcriptPath the session's transcript, which may show live background work
 * @param options.lastMessage the message the agent ended its turn with
 */
export function stopVerdict(ticketDir: string, { exists = existsSync, read = (p: string) => readFileSync(p, "utf8"), write = (p: string, t: string) => writeFileSync(p, t),
  readOutcome = readOutcomeFile, planNames = planFileNames, pull = pullNowViaCommand, transcriptPath, lastMessage }: {
  exists?: (path: string) => boolean; read?: (path: string) => string; write?: (path: string, text: string) => void;
  readOutcome?: (path: string) => OutcomeRead | null;
  planNames?: (planDir: string) => string[];
  pull?: (url: string) => PullNow | null;
  transcriptPath?: string;
  lastMessage?: string;
} = {}): HookResult {
  const outcome = join(ticketDir, OUTCOME_FILE);
  const counter = join(ticketDir, STOP_COUNT_FILE);
  const io: StopIo = { exists, read, write, planNames, pull };
  write(join(ticketDir, STOP_ACTIVE_FILE), String(Date.now()));
  try {
    const found = currentOutcome(ticketDir, readOutcome(outcome), io);
    if (found === null && interactiveWriter(ticketDir, io)) {
      write(counter, "0");
      write(join(ticketDir, WAITING_FILE), `${JSON.stringify({ question: questionAsked(lastMessage, transcriptPath, read), at: Date.now() })}\n`);
      return ALLOW;
    }
    const judged: Judgment = stopJudgment({ ticketDir, outcome, found, io, lastMessage, transcriptPath, read });
    if ("verdict" in judged) return allowedStopVerdict({ ticketDir, counter, found, io, verdict: judged.verdict });
    const refused = exists(counter) ? Number.parseInt(read(counter), 10) || 0 : 0;
    if (refused >= MAX_STOP_REFUSALS) return { code: 0, say: [`ticket-mode: ${refused} stops in a row ${judged.stuck}.`] };
    write(counter, String(refused + 1));
    return refuse(judged.ask);
  } finally {
    rmSync(join(ticketDir, STOP_ACTIVE_FILE), { force: true });
  }
}

/**
 * The judgment `ask` stands for: the first stop judgment that answers the outcome file it found, else the outcome's own verdict; and what to write
 * before stopping when it found no outcome file. A plan that misses a blocker pull request or claims a folder other tickets write into is judged here too.
 */
function stopJudgment(ask: StopAsk): Judgment {
  const { ticketDir, outcome, found, io, lastMessage, transcriptPath, read } = ask;
  if (found === null) return { ask: `write ${outcome} before you stop, with one of the outcomes your brief lists, such as { "kind": "needs-human", "reason": "..." }.`, stuck: `without ${outcome}, so this one is allowed and the board records no outcome` };
  return offListStop(ticketDir, found, io) ?? cycleStop(ticketDir, found, io) ?? standoffStop(ticketDir, found, io) ?? decisionsRoundStop(ticketDir, found, io, questionAsked(lastMessage, transcriptPath, read)) ?? judgeOutcome({ outcome, stamp: join(ticketDir, WORKING_STOP_FILE), transcriptPath, writer: writerModeOf(ticketDir, io) }, found, io);
}

/**
 * The verdict `allowed` stands for, on a stop the outcome file allows: a plan retry is asked for and answers on its own when it refuses — a plan that
 * misses a blocker pull request is refused once, before the planner ends, and the refusal is no outcome problem, the count left as it is (A11-207),
 * and so is a plan that claims a folder other tickets write into (A11-212), asked after the findings, so that each refusal names one thing to fix —
 * else the count is reset and `allowed.verdict` answers, the retry's when it has one.
 */
function allowedStopVerdict(allowed: { ticketDir: string; counter: string; found: OutcomeRead | null; io: StopIo; verdict: HookResult }): HookResult {
  const { ticketDir, counter, found, io, verdict } = allowed;
  const retry = verdict.code === 0 && found !== null ? findingsRetry(ticketDir, found, io) ?? claimsRetry(ticketDir, found, io) : null;
  if (retry?.code === 2) return retry;
  io.write(counter, "0");
  return retry ?? verdict;
}

/**
 * Reads the outcome file once. The file is opened and both its text and its mtime come from that open descriptor, so a file the board moves aside after
 * the open is still read. Null only when there is no file at `path`: any other failure is thrown, and the stop is allowed out loud (A11-152).
 */
export function readOutcomeFile(path: string): OutcomeRead | null {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    const text = readFileSync(fd, "utf8");
    return { text, mtime: fstatSync(fd).mtimeMs };
  } finally {
    closeSync(fd);
  }
}

/**
 * The pull request's head and description through `ticket:pull-now`, which reads it through the enabled code host as the board does (A11-290): a call to GitHub belongs in `plugins/github/` (ADR 0012), so the hook asks the tool's own command and
 * never `gh`. Null when the command cannot say.
 * @param url the pull request's address
 */
function pullNowViaCommand(url: string): PullNow | null {
  try {
    const out = execFileSync(process.execPath, [fileURLToPath(new URL("./pull-now-command.ts", import.meta.url)), url], { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] });
    const { head, body } = JSON.parse(out) as { head?: unknown; body?: unknown };
    return typeof head === "string" ? { head, body: typeof body === "string" ? body : "" } : null;
  } catch {
    return null;
  }
}

/**
 * The judgment of the outcome file as it stands: refused when the contract refuses it, allowed unless it says `working`, and `working` judged on its own.
 * A near miss the board can read is refused too, and the problem names the field the contract wants, so the worker fixes the file in the same turn.
 * @param subject what is judged: the outcome file's path, the stamp a working outcome leaves, the session's transcript and the new-ticket run's mode
 * @param outcome the outcome file as it was read
 * @param outcome.text its text
 * @param outcome.mtime its modification time in ms
 * @param io the filesystem the judgment reads and writes
 */
function judgeOutcome(subject: StopSubject, { text, mtime }: OutcomeRead, io: StopIo): Judgment {
  if (subject.writer !== null) return judgeWriterOutcome(subject.outcome, text, subject.writer);
  const checked = checkOutcome(text);
  if ("problem" in checked) {
    const stuck = checked.ok
      ? `on the same outcome in ${subject.outcome}, which the board can read though it is not in the contract's shape, so this one is allowed and the board records what it reads`
      : `on the same invalid outcome in ${subject.outcome}, so this one is allowed and the board hands the run back for a person`;
    return { ask: `${checked.problem}. Write ${subject.outcome} again as the last thing you do, in the shape your brief shows.`, stuck };
  }
  return checked.outcome.kind === "working" ? judgeWorking(subject, mtime, io, checked.outcome.waits) : { verdict: ALLOW };
}

/**
 * A `working` outcome: allowed once its stamp is written, while live background work will wake the worker (A11-80, A11-85), or while the outcome declares the events it waits on, which the board polls and prompts the
 * worker for (A11-245): such a worker has no shell of its own running, and ends its turn to be woken. Refused otherwise. A second stop on the same file is refused either way, once the work or the board has woken the worker.
 * @param subject the outcome file's path, the stamp a working outcome leaves, and the session's transcript
 * @param subject.outcome the outcome file's path
 * @param subject.stamp the file that records the time of a working outcome let through
 * @param subject.transcriptPath the session's transcript, which may show live background work
 * @param mtime the outcome file's modification time in ms
 * @param io the filesystem the judgment reads and writes
 * @param waits the events the outcome declares it waits on, when it declares any
 */
function judgeWorking({ outcome, stamp, transcriptPath }: StopSubject, mtime: number, io: StopIo, waits?: readonly Wait[]): Judgment {
  const declared = waits !== undefined;
  const working = String(mtime);
  const stuck = `on the same working outcome in ${outcome}, so this one is allowed and the board keeps the run in progress`;
  if (io.exists(stamp) && io.read(stamp).trim() === working) {
    const woken = declared ? "the board woke you for the wait it declares" : "your background work woke you";
    return { ask: `${outcome} still says working from before ${woken}: write it again with how the run stands now, or with { "kind": "working", "reason": "..." } again if more of it is still running.`, stuck };
  }
  const work = declared ? null : liveWork(transcriptPath, io.read);
  if (work !== null && work.unreadable === undefined && work.live === 0) {
    return { ask: `${NOTHING_WAKES}. ${outcome} says working, but none of your background work (a background shell, a Monitor or a background agent) is running: wait for the work in the foreground, declare what you wait on in waitingOn (a fleet job, a CI run, a pull request, a ticket, a fleet lease with \`{ "fleetLease": "<holder or label>" }\`, or a free fleet with \`{ "fleet": "free" }\`), or write the outcome the run ended on.`, stuck };
  }
  io.write(stamp, working);
  return { verdict: work === null || work.unreadable === undefined ? ALLOW : { code: 0, say: [`ticket:hook: could not read the transcript (${work.unreadable}), so working is ALLOWED.`] } };
}

/**
 * The background work the session's transcript shows as live: its count, or the reason it could not be read (the Stop payload named no transcript,
 * or the file is not there or not readable). A transcript that cannot be read is not a refusal: the caller allows the stop out loud.
 * @param transcriptPath the session's transcript, or undefined when the payload names none
 * @param read reads the text of a file at a path
 */
function liveWork(transcriptPath: string | undefined, read: (path: string) => string): { live: number; unreadable?: string } {
  if (transcriptPath === undefined) return { live: 0, unreadable: "the Stop payload names no transcript_path" };
  try {
    return { live: liveCount(liveBackgroundWork(read(transcriptPath))) };
  } catch (err) {
    return { live: 0, unreadable: `${transcriptPath}: ${String((err as Error)?.message ?? err).split("\n")[0]}` };
  }
}

/**
 * The judgment of a new-ticket run's outcome file (A11-267): the writer's own contract, `parseWriterOutcome`, which is the one the board reads it with (`pool-board-runs.ts`). The kinds a ticket worker ends on are not the writer's:
 * a writer ends on `tickets`, `created`, `decided` or `needs-human`, so `created` is allowed here and refused for a worker, and a writer's `working` is refused, since nothing in its brief lets it wait.
 * @param outcome the outcome file's path
 * @param text the outcome file's text
 * @param mode the new-ticket run's mode
 */
function judgeWriterOutcome(outcome: string, text: string, mode: WriterMode): Judgment {
  const parsed = parseWriterOutcome(text, mode);
  const problem = typeof parsed === "string" ? parsed : parsed.kind === "tickets" ? attachmentProblem(dirname(outcome), parsed.tickets) : null;
  if (problem === null) return { verdict: ALLOW };
  return { ask: `${outcome}: ${problem}. Write ${outcome} again as the last thing you do, in the shape your brief shows.`, stuck: `on the same invalid outcome in ${outcome}, so this one is allowed and the board fails the run` };
}

/**
 * The refusal of a stop that is not on the escalation list (A11-257): a `needs-human` outcome that names no item of the list, or a `planned` one that leaves a `QUESTION.md` naming none. It is a {@link Judgment}, so it
 * is counted and bounded like every other refusal: past {@link MAX_STOP_REFUSALS} the stop is allowed, and the board marks it "Off the escalation list:" so that it is seen and counted. Null for a stop that stands, a run that is exempt,
 * and an outcome the contract refuses (the next judgment names that). Only the items of the escalation list reach a person.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param io the filesystem the judgment reads and writes
 */
function offListStop(ticketDir: string, { text }: OutcomeRead, io: StopIo): Judgment | null {
  if (exemptFromEscalation(ticketDir, io)) return null;
  const checked = checkOutcome(text);
  if ("problem" in checked) return null;
  const { outcome } = checked;
  if (outcome.kind === "needs-human") return escalationItem(outcome.escalation) === undefined ? offListOutcome(join(ticketDir, OUTCOME_FILE), outcome.escalation) : null;
  if (outcome.kind === "working") return offListSessionWait(join(ticketDir, OUTCOME_FILE), outcome.waits ?? []);
  return outcome.kind === "planned" ? offListQuestion(offListQuestions(ticketDir, io)) : null;
}

/**
 * The `QUESTION.md` files of a planning run's plan folders (the list its brief wrote lists them) that name no item of the escalation list. A run with no such list has none to check. A list that is there and cannot be read is
 * `unread` and never an empty answer: the stop is then allowed out loud, as the other plan checks allow it, and the board's own check of a `QUESTION.md` marks one that names no item (`pool-settle.ts`).
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function offListQuestions(ticketDir: string, io: StopIo): OffListQuestions {
  const given = join(ticketDir, FINDINGS_GIVEN_FILE);
  if (!io.exists(given)) return { found: [] };
  try {
    const rows = parseFindingsGiven(io.read(given));
    if (rows === null) return { unread: `${given} is not a list of tickets` };
    return { found: rows.flatMap(({ key, planDir }) => {
      const path = join(planDir, QUESTION_FILE);
      return io.exists(path) && escalationItem(questionEscalation(io.read(path))) === undefined ? [{ key, path }] : [];
    }) };
  } catch (err) {
    return { unread: `${given} cannot be read (${firstLine(err)})` };
  }
}

/**
 * The judgment of a `working` outcome in `file` that waits on a person's session without naming an item of the list (A11-460), or null when every `session` wait names one, or there is none. Waits on jobs, runs and CI name no person.
 * @param file the outcome file's path
 * @param waits the events the outcome declares it waits on
 */
function offListSessionWait(file: string, waits: readonly Wait[]): Judgment | null {
  const off = waits.flatMap((wait) => (wait.kind === "session" && escalationItem(wait.escalation) === undefined ? [wait] : []));
  if (off.length === 0) return null;
  const named = off.map(({ ask, escalation }) => `"${ask.slice(0, 80)}" ${escalation === undefined ? "names no item" : `names "${escalation}", which is not an item`}`).join("; ");
  return { ask: offListRefusal(`${file} is a working outcome that waits on the person's session without naming an item of the escalation list (\`{ "session": "<ask>", "escalation": "<id>" }\`): ${named}. If a command on this host can read the fact, run it now and quote its output as the evidence instead`), stuck: `on a working outcome in ${file} whose session wait is not on the escalation list, so this one is allowed and the board marks it "Off the escalation list"` };
}

/**
 * The judgment of a `needs-human` outcome in `file` that names no item of the list.
 * @param file the outcome file's path
 * @param named what the outcome wrote in `escalation`, if anything
 */
function offListOutcome(file: string, named: string | undefined): Judgment {
  const wrote = named === undefined ? "names no item" : `names "${named}", which is not an item`;
  return { ask: offListRefusal(`${file} is a needs-human outcome that ${wrote} of the escalation list`), stuck: `on a needs-human outcome in ${file} that is not on the escalation list, so this one is allowed and the board marks it "Off the escalation list"` };
}

/**
 * The judgment of the planner's `QUESTION.md` files that name no item of the list, or null when there are none. An unreadable list of plan folders allows the stop out loud.
 * @param checked the questions found, or the reason the list could not be read
 */
function offListQuestion(checked: OffListQuestions): Judgment | null {
  if ("unread" in checked) return { verdict: { code: 0, say: [`ticket:hook: ${checked.unread}, so the plan's QUESTION.md files were not checked against the escalation list and the stop is ALLOWED; the board marks one that names no item.`] } };
  const questions = checked.found;
  if (questions.length === 0) return null;
  const listed = questions.map(({ key, path }) => `${key}: ${path}`).join("; ");
  return { ask: offListRefusal(`${listed} is a question whose first line is not \`**Escalation:** <id>\` with the id of an item of the escalation list`), stuck: `on a QUESTION.md that is not on the escalation list (${listed}), so this one is allowed and the board marks it "Off the escalation list"` };
}

/**
 * A STAND-OFF ROUND'S `reviewed` (A11-290). The planner's round (`standoff-planner-run`) must have written its decision (`standoff-decision.json`: amended or upheld, with a reason) and, for an amended one, the amended plan in its plan folder. The worker's round
 * (`standoff-round.json`, the head and a hash of the description each pull request had when the round began) must have changed something: a `reviewed` that leaves every pull request at the same head with the same description is a second reply with no change, and is
 * refused unless the worker stops on an item of the escalation list. Both are counted and bounded like every refusal. A pull request `gh` cannot read allows the stop out loud, as the other checks do. Null for a run that is neither, and for an outcome that is not `reviewed`.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param io the filesystem the check reads
 */
function standoffStop(ticketDir: string, { text }: OutcomeRead, io: StopIo): Judgment | null {
  const checked = checkOutcome(text);
  if ("problem" in checked || checked.outcome.kind !== "reviewed") return null;
  if (io.exists(join(ticketDir, CAP_PLANNER_FILE))) return capDecisionStop(ticketDir, io);
  if (io.exists(join(ticketDir, STANDOFF_PLANNER_FILE))) return plannerDecisionStop(ticketDir, io);
  const round = join(ticketDir, STANDOFF_ROUND_FILE);
  return io.exists(round) ? unchangedStop(round, io) : null;
}

/**
 * The refusal of the deciding agent's `reviewed` for a stand-off that has no usable decision, or null when it has one: the board's own rule for the file (`standoff-decision.ts`) judges it.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function plannerDecisionStop(ticketDir: string, io: StopIo): Judgment | null {
  const file = join(ticketDir, STANDOFF_DECISION_FILE);
  const planDir = join(ticketDir, PLAN_DIR);
  const judge = (text: string): string | null => {
    const read = parseStandoffDecision(text, file, { dir: planDir, files: io.planNames(planDir).length });
    return typeof read === "string" ? read : null;
  };
  return decisionFileStop(file, io, { missing: "this is the deciding agent's round for a stand-off", hint: '`{ "decision": "amended" | "upheld" | "overridden", "reason": "<one or two sentences, quoting the evidence you read>" }`', judge });
}

/**
 * The refusal of a planner's `reviewed` (or, for a wait-cycle round, `planned`: `ends`) that has no usable decision file, or null when it has one: `missing` says why the file is wanted, `hint` how to write it, and `judge` answers the words that refuse the file's text, or null when it will do.
 * @param file the decision file's path
 * @param io the filesystem the check reads
 * @param options what the refusal says, and how the file is judged
 * @param options.missing why the file is wanted
 * @param options.hint how to write the file
 * @param options.judge the words that refuse the file's text, or null when it will do
 * @param options.ends the outcome the planner writes again after the file, `reviewed` by default
 */
function decisionFileStop(file: string, io: StopIo, { missing, hint, judge, ends = "reviewed" }: Readonly<{ missing: string; hint: string; judge: (text: string) => string | null; ends?: "reviewed" | "planned" }>): Judgment | null {
  const stuck = `without a usable ${file}, so this one is allowed and the board hands the run to a person`;
  const ask = (why: string): Judgment => ({ ask: `${why}. Write ${file} as ${hint} before you write ${ends} again.`, stuck });
  if (!io.exists(file)) return ask(`${missing}, and ${file} is not there`);
  try {
    const refusal = judge(io.read(file));
    return refusal === null ? null : ask(refusal);
  } catch (err) {
    return ask(`${file} cannot be read (${firstLine(err)})`);
  }
}

/**
 * The refusal of the round-cap planner's `reviewed` that has no usable decision, or null when it has one.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function capDecisionStop(ticketDir: string, io: StopIo): Judgment | null {
  const file = join(ticketDir, CAP_DECISION_FILE);
  const hint = '`{ "decision": "round", "reason": "<the Decision, in words>" }` or `{ "decision": "waiting", "ticket": "<KEY>", "reason": "<what it waits on>" }` (to escalate, write a `needs-human` outcome that names an item of the escalation list instead)';
  const judge = (text: string): string | null => {
    const read = parseCapDecision(text, file);
    return typeof read === "string" ? read : null;
  };
  return decisionFileStop(file, io, { missing: "this is the planner's round for a run at the board's round cap", hint, judge });
}

/**
 * The refusal of a stand-off worker's `reviewed` that changed no pull request's head or description since the round began, or null when something changed or could not be told.
 * @param round the file that records each pull request's head and description when the round began
 * @param io the filesystem and the pull request reader the check uses
 */
function unchangedStop(round: string, io: StopIo): Judgment | null {
  let began: Record<string, { head?: unknown; body?: unknown }>;
  try {
    began = JSON.parse(io.read(round)) as typeof began;
  } catch (err) {
    return { verdict: { code: 0, say: [`ticket:hook: ${round} cannot be read (${firstLine(err)}), so the stand-off round's change was not checked and the stop is ALLOWED.`] } };
  }
  const unchanged: string[] = [];
  for (const [url, then] of Object.entries(began)) {
    const now = io.pull(url);
    if (now === null) return { verdict: { code: 0, say: [`ticket:hook: ${url} could not be read, so the stand-off round's change was not checked and the stop is ALLOWED.`] } };
    const sameBody = typeof then.body !== "string" || bodyHash(now.body) === then.body;
    if (now.head === then.head && sameBody) unchanged.push(url);
    else return null;
  }
  if (unchanged.length === 0) return null;
  return { ask: `This round answers a stand-off: the reviewer is still not convinced at an unchanged head after your reply. ${unchanged.join(", ")} has the head and the description it had when the round began, so this is a second reply with no change, which is refused. `
    + `Meet the re-reviewer's reasons: change the code, or the measurement or the evidence they name (push, or change the description), then write reviewed again. If you cannot, stop with a \`needs-human\` outcome that names an item of the escalation list:\n\n${escalationList()}`,
  stuck: `on a stand-off round that changed nothing at ${unchanged.join(", ")}, so this one is allowed and the board's A11-213 flag stands behind it` };
}

/**
 * A `reviewed` THAT ANSWERS A CHANGE OF THE TICKET'S DECISIONS (A11-305). A round whose brief opens with new lines of the Decisions (`decisions-round.json`) that pushed to no pull request must quote them in its final message and say why the pull requests already meet them;
 * otherwise it is refused, counted and bounded like every refusal. See `decisions-stop.ts`. Null for any other round and any other outcome.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param io the filesystem the check reads
 * @param said what the run said as it ended its turn, which the round's decision is read from
 */
function decisionsRoundStop(ticketDir: string, { text }: OutcomeRead, io: StopIo, said: string): Judgment | null {
  const checked = checkOutcome(text);
  if ("problem" in checked) return null;
  const judged = checked.outcome.kind === "reviewed" ? decisionsStop(ticketDir, `${said}\n${text}`, io) : null;
  if (judged === null) return null;
  return "ask" in judged ? judged : { verdict: { code: 0, say: [judged.say] } };
}

/**
 * A WAIT-CYCLE ROUND'S `planned` (A11-497). The planner's round for a wait cycle of blockers alone (`cycle-planner-run`, which holds the cycle's blocker relations) must have written its decision (`cycle-decision.json`): one of those relations,
 * which the board stops waiting on, and why. Counted and bounded like every refusal. A mark that cannot be read allows the stop out loud: the board reads the decision again as it settles the round, against the relations it recorded. Null
 * for any other run, and for an outcome that is not `planned`: a `needs-human` that names an item of the escalation list needs no decision.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param io the filesystem the check reads
 */
function cycleStop(ticketDir: string, { text }: OutcomeRead, io: StopIo): Judgment | null {
  const mark = join(ticketDir, CYCLE_PLANNER_FILE);
  if (!io.exists(mark)) return null;
  const checked = checkOutcome(text);
  if ("problem" in checked || checked.outcome.kind !== "planned") return null;
  const edges = cycleMarkOf(mark, io);
  if (typeof edges === "string") return { verdict: { code: 0, say: [`ticket:hook: ${edges}, so the wait-cycle round's decision was not checked and the stop is ALLOWED.`] } };
  const file = join(ticketDir, CYCLE_DECISION_FILE);
  const hint = `\`{ "from": "<KEY>", "blocker": "<KEY>", "reason": "<one line>" }\`, naming one of ${relationsWords(edges)} (to escalate, write a \`needs-human\` outcome that names an item of the escalation list instead)`;
  const judge = (decided: string): string | null => {
    const read = parseCycleDecision(decided, file, edges);
    return typeof read === "string" ? read : null;
  };
  return decisionFileStop(file, io, { missing: "this is the planner's round for a wait cycle", hint, judge, ends: "planned" });
}

/**
 * The blocker relations the wait-cycle round's mark holds, or the words that say why it cannot be read.
 * @param mark the wait-cycle round's mark file
 * @param io the filesystem the check reads
 */
function cycleMarkOf(mark: string, io: StopIo): ReturnType<typeof parseCycleMark> {
  try {
    return parseCycleMark(io.read(mark), mark);
  } catch (err) {
    return `${mark} cannot be read (${firstLine(err)})`;
  }
}

/**
 * The outcome a stop judges: the file as it was read, unless the board marked it stale when a parked run resumed. An outcome written at or before the
 * mark is the one the run parked on, so it is no outcome (A11-152). A mark that is not a number makes every outcome stale: the refusal is bounded by the
 * count, so a worker is never held longer than a missing outcome holds it.
 * @param ticketDir the run's ticket folder
 * @param found the outcome file as it was read, or null when there is none
 * @param io the filesystem the check reads
 */
function currentOutcome(ticketDir: string, found: OutcomeRead | null, io: StopIo): OutcomeRead | null {
  const mark = join(ticketDir, STALE_OUTCOME_FILE);
  if (found === null || !io.exists(mark)) return found;
  return isStale(found.mtime, io.read(mark)) ? null : found;
}

/**
 * The mode of the new-ticket run whose mark is in the folder (a mark that names none, or cannot be read, is `quick`), or null when the folder holds no mark: it is a ticket run's.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function writerModeOf(ticketDir: string, io: StopIo): WriterMode | null {
  const mark = join(ticketDir, WRITER_FILE);
  if (!io.exists(mark)) return null;
  try {
    const { mode } = JSON.parse(io.read(mark)) as { mode?: unknown };
    return mode === "grill" || mode === "verify" || mode === "migrate" ? mode : "quick";
  } catch {
    return "quick";
  }
}

/**
 * Whether a new-ticket run is grill: its mark names the mode, and the person answers its questions in its terminal, so it may end a turn with no
 * outcome while it waits (A11-124). A mark that is not that mode's, or not read, is not grill.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function interactiveWriter(ticketDir: string, io: StopIo): boolean {
  const mark = join(ticketDir, WRITER_FILE);
  if (!io.exists(mark)) return false;
  try {
    return (JSON.parse(io.read(mark)) as { mode?: unknown }).mode === "grill";
  } catch {
    return false;
  }
}

/**
 * The question a grill run asked before it ended its turn: the Stop payload's last message when it carries one, else the transcript's last assistant
 * text, else "". A transcript that cannot be read gives "", and the board shows its fixed line for a wait with no question (A11-129).
 * @param lastMessage the message the agent ended its turn with, if the payload carries it
 * @param transcriptPath the session's transcript, or undefined when the payload names none
 * @param read reads the text of a file at a path
 */
function questionAsked(lastMessage: string | undefined, transcriptPath: string | undefined, read: (path: string) => string): string {
  const said = lastMessage?.trim() ?? "";
  if (said !== "") return said;
  if (transcriptPath === undefined) return "";
  try {
    return lastAssistantText(read(transcriptPath));
  } catch {
    return "";
  }
}

/**
 * The plain markdown files of a plan folder of 1 MB or less, by name: the files the board attaches (`planFiles` in `pool-settle.ts`). Anything else it leaves out, and the board refuses the plan for it.
 * @param planDir the plan folder
 */
function planFileNames(planDir: string): string[] {
  if (!existsSync(planDir)) return [];
  return readdirSync(planDir).sort().filter((name) => {
    const info = lstatSync(join(planDir, name));
    return info.isFile() && name.endsWith(".md") && info.size <= PLAN_FILE_BYTES;
  });
}

/**
 * The one automatic retry of a plan that misses a blocker pull request (A11-207): a `planned` outcome, a brief that listed pull requests (`findings-given.json`), no retry made yet (`findings-retried.json`),
 * and a plan folder, without a question, whose plan files fail the check the board's settle step applies (`blocker-findings-check.ts`). The mark is written, the outcome is marked stale, and the stop is refused with the missing
 * addresses and the line form, which Claude Code hands back to the planner's own session. Null when the stop stands; a result allowing the stop, out loud, when the list or a plan cannot be read, since the
 * board's own check is the backstop. The `planned` outcome stays on disk while the planner fixes its plan, so it is marked stale, or the board would settle the refused plan.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param read.mtime its modification time in ms
 * @param io the filesystem the check reads and writes
 */
function findingsRetry(ticketDir: string, { text, mtime }: OutcomeRead, io: StopIo): HookResult | null {
  const given = join(ticketDir, FINDINGS_GIVEN_FILE);
  const retried = join(ticketDir, FINDINGS_RETRIED_FILE);
  if (!retryDue(text, io, { given, retried })) return null;
  try {
    const rows = parseFindingsGiven(io.read(given));
    if (rows === null) return { code: 0, say: [`ticket:hook: ${given} is not a list of tickets, so the plan was not checked and the stop is ALLOWED.`] };
    const misses = rows.flatMap(({ key, planDir, urls }) => {
      const names = urls.length === 0 || io.exists(join(planDir, QUESTION_FILE)) ? [] : io.planNames(planDir);
      const miss = names.length === 0 ? null : findingsMiss(names.map((name) => io.read(join(planDir, name))), urls);
      return miss === null ? [] : [{ key, planDir, missing: miss.missing }];
    });
    if (misses.length === 0) return null;
    io.write(retried, `${JSON.stringify({ at: Date.now(), missing: Object.fromEntries(misses.map(({ key, missing }) => [key, missing])) })}\n`);
    io.write(join(ticketDir, STALE_OUTCOME_FILE), `${mtime}\n`);
    return refuse(retryAsk(misses, join(ticketDir, OUTCOME_FILE)));
  } catch (err) {
    return { code: 0, say: [`ticket:hook: could not check the plan against ${given} (${String((err as Error)?.message ?? err).split("\n")[0]}), so the stop is ALLOWED and the board's check decides.`] };
  }
}

/**
 * Whether a plan check may refuse a stop once: the outcome says `planned`, the list the brief wrote for the check is there (`given`), and the mark of the retry (`retried`) is not.
 * @param outcomeText the outcome file's text
 * @param io the filesystem the check reads
 * @param paths the files the check uses
 * @param paths.given the list the brief wrote for the check
 * @param paths.retried the mark of the retry
 */
function retryDue(outcomeText: string, io: StopIo, { given, retried }: Readonly<{ given: string; retried: string }>): boolean {
  if (io.exists(retried) || !io.exists(given)) return false;
  const checked = checkOutcome(outcomeText);
  return !("problem" in checked) && checked.outcome.kind === "planned";
}

/**
 * The one automatic retry of a plan that claims a folder other tickets write into (A11-212) or another ticket's own folder (HEY-319): a `planned` outcome, a brief that listed the paths other tickets hold, no retry made yet,
 * and a plan folder, without a question, whose paths fail the check the board's settle step applies (`path-claims.ts`). For a batch the tickets are also checked against each other, unless the batch's `order.json` orders
 * them. The mark is written, the outcome is marked stale, and the stop is refused with the folders and the narrower forms. Null when the stop stands; a result allowing the stop, out loud, when the list cannot be read, since the
 * board's own check is the backstop. The `planned` outcome stays on disk while the planner narrows its plan, so it is marked stale, or the board would settle the refused plan.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param read.mtime its modification time in ms
 * @param io the filesystem the check reads and writes
 */
function claimsRetry(ticketDir: string, { text, mtime }: OutcomeRead, io: StopIo): HookResult | null {
  const given = join(ticketDir, CLAIMS_GIVEN_FILE);
  const retried = join(ticketDir, CLAIMS_RETRIED_FILE);
  if (!retryDue(text, io, { given, retried })) return null;
  try {
    const held = parseClaimsGiven(io.read(given));
    if (held === null) return { code: 0, say: [`ticket:hook: ${given} is not a list of held paths, so the plan was not checked and the stop is ALLOWED.`] };
    const plans = planClaims(ticketDir, io);
    if (plans === null) return { code: 0, say: [`ticket:hook: the list of this run's plan folders beside ${given} is missing or is not a list, so the plan was not checked and the stop is ALLOWED.`] };
    const order = batchOrder(plans, io);
    const misses = plans.flatMap(({ key, planDir, paths, others }) => {
      const folders = folderClaimMisses(paths, [...held, ...siblingClaims(key, plans, order)]);
      return folders.length === 0 && others.length === 0 ? [] : [{ key, planDir, folders, others }];
    });
    if (misses.length === 0) return null;
    const asked = misses.flatMap(({ folders, others }) => [...folders, ...others].map(({ folder }) => folder));
    io.write(retried, `${JSON.stringify({ at: Date.now(), folders: asked })}\n`);
    io.write(join(ticketDir, STALE_OUTCOME_FILE), `${mtime}\n`);
    return refuse(claimsRetryAsk(misses, join(ticketDir, OUTCOME_FILE)));
  } catch (err) {
    return { code: 0, say: [`ticket:hook: could not check the plan against ${given} (${String((err as Error)?.message ?? err).split("\n")[0]}), so the stop is ALLOWED and the board's check decides.`] };
  }
}

/**
 * The order a batch planner wrote beside its tickets' plan folders (`order.json`), or null for a ticket planned alone, a batch that wrote none yet, or one the board would refuse (which sequences nothing).
 * @param plans the plans of the run's tickets
 * @param io the filesystem the read uses
 */
function batchOrder(plans: readonly Readonly<{ key: string; planDir: string }>[], io: StopIo): Order | null {
  if (plans.length < 2) return null;
  const file = join(dirname(plans[0].planDir), ORDER_FILE);
  if (!io.exists(file)) return null;
  const parsed = parseOrder(io.read(file), plans.map(({ key }) => key));
  return "order" in parsed ? parsed.order : null;
}

/**
 * The plans of a planning run, by ticket: each ticket's plan folder and the paths its plan claims, from the list the brief wrote beside the outcome (it names every ticket of the run and its plan folder).
 * A ticket with a question, or with no plan file, claims none. Null when the list is missing or is not one.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function planClaims(ticketDir: string, io: StopIo): { key: string; planDir: string; paths: string[]; others: OtherTicketFolder[] }[] | null {
  const listed = join(ticketDir, FINDINGS_GIVEN_FILE);
  const rows = io.exists(listed) ? parseFindingsGiven(io.read(listed)) : null;
  return rows === null ? null : rows.map(({ key, planDir }) => {
    const names = io.exists(join(planDir, QUESTION_FILE)) ? [] : io.planNames(planDir);
    const texts = names.map((name) => io.read(join(planDir, name)));
    return { key, planDir, paths: texts.flatMap((text) => planClaimPaths(text, key)), others: texts.flatMap((text) => otherTicketFolders(text, key)) };
  });
}

/**
 * The pre-PR review verdict for a call the other refusals allowed. Its files are protected whenever the setting's copy is there, named or not, so no
 * worker can delete a copy it cannot read and turn the gate off. A named skill runs the gate; a copy with a problem refuses the pushes and pull requests
 * it holds, since the gate cannot tell what it asked for; no copy is no gate at all.
 * @param toolName the tool that is called
 * @param input the tool's input
 * @param ticketDir the run's ticket folder
 * @param review the setting, as `prReviewSetting` reads it
 * @param review.skill the review skill the setting names, or null when it names none
 * @param review.problem why the setting's copy cannot be read or names no skill, when it cannot
 */
function prReviewVerdict(toolName: string, input: Record<string, unknown>, ticketDir: string, review: { skill: string | null; problem?: string }): HookResult {
  const target = toolName === "Bash" ? String(input.command ?? "") : FILE_TOOLS.has(toolName) ? String(input.file_path ?? input.notebook_path ?? "") : "";
  const present = review.skill !== null || review.problem !== undefined;
  if (present && PR_REVIEW_FILE_REFUSAL.pattern.test(target)) return refuse(PR_REVIEW_FILE_REFUSAL.why);
  if (review.skill !== null) return prReviewGate(toolName, input, ticketDir, review.skill);
  if (review.problem !== undefined && toolName === "Bash" && heldCommand(target)) {
    return refuse(`${review.problem}, so the pre-PR review cannot be checked: a push or a pull request is refused until it can be read`);
  }
  return ALLOW;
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
 * Whether a Bash command runs, or may run, a call that opens a pull request or pushes, not one that only mentions it: the commands the gate holds until the review has run. PURE.
 * @param command the Bash command
 */
export function heldCommand(command: string): boolean {
  return mayRun(command, readCommand(command), PUSH_OR_OPEN);
}

/**
 * The gate for a tool call the other refusals allowed, when the setting names a skill. A push or a pull request is refused unless the review has run since
 * the last commit. A call that is a review or a commit is logged, one line, so parallel calls cannot lose one. A log the gate cannot read or write refuses
 * the call that needs it, since the gate would otherwise pass on state it could not check (A11-86).
 * @param toolName the tool that is called
 * @param input the tool's input
 * @param ticketDir the run's ticket folder
 * @param skill the review skill the setting names
 */
function prReviewGate(toolName: string, input: Record<string, unknown>, ticketDir: string, skill: string): HookResult {
  const log = join(ticketDir, PR_REVIEW_LOG_FILE);
  const command = toolName === "Bash" ? String(input.command ?? "") : "";
  const event = prReviewEvent(toolName, input, skill);
  if (event === null && !heldCommand(command)) return ALLOW;
  let events: string[];
  try {
    events = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line !== "") : [];
  } catch (err) {
    return refuse(`${log} cannot be read (${firstLine(err)}), so the pre-PR review cannot be checked for this call`);
  }
  const refusal = prReviewRefusal(command, events, skill);
  if (refusal !== null) return refuse(refusal);
  if (event === null) return ALLOW;
  try {
    appendFileSync(log, `${event}\n`);
  } catch (err) {
    return refuse(`${log} cannot be written (${firstLine(err)}), so this ${event} cannot be recorded for the pre-PR review`);
  }
  return ALLOW;
}

/**
 * The gate's refusal for a Bash command that would open a pull request or push, or null when it may run. It may run only when the log's last event is
 * `review` and the command makes no commit itself: `git commit ... && git push` would push what the review never saw. PURE.
 * @param command the Bash command the call runs
 * @param log the gate's events so far, one per line of the log
 * @param skill the review skill the setting names
 */
export function prReviewRefusal(command: string, log: readonly string[], skill: string): string | null {
  if (!heldCommand(command)) return null;
  const commits = gitSubcommands(command).some((subcommand) => COMMIT_SUBCOMMANDS.has(subcommand));
  if (log[log.length - 1] === "review" && !commits) return null;
  const why = commits ? "this command commits, so the skill cannot have reviewed what it pushes: commit first, run the skill, then push"
    : `it has not run since your last commit`;
  return `run the \`${skill}\` skill on your whole diff before you push or open a pull request: ${why}. Fix what it finds, re-run the tests, commit, and run it again until it finds nothing.`;
}

/**
 * What a tool call means to the pre-PR review gate: `review` when it runs the configured skill, `commit` when it is a git command that makes a commit,
 * and null for any other call. A skill named with a leading `/` is the same skill. PURE.
 * @param toolName the tool that is called
 * @param input the tool's input
 * @param skill the review skill the setting names
 */
export function prReviewEvent(toolName: string, input: Record<string, unknown>, skill: string): "review" | "commit" | null {
  if (toolName === "Skill") return String(input.skill ?? input.name ?? "").replace(/^\//, "") === skill ? "review" : null;
  return toolName === "Bash" && gitSubcommands(String(input.command ?? "")).some((subcommand) => COMMIT_SUBCOMMANDS.has(subcommand)) ? "commit" : null;
}

/**
 * The pre-PR review setting from the copy of `tickets.prReview` beside the outcome file. No copy is no review: `skill` null and no `problem`. A copy
 * that names a skill is `skill`. A copy that is there but cannot be read, or names no skill, is a `problem`: the gate cannot tell what the machine asked
 * for, so the pushes and pull requests it holds are refused, and its files stay protected (A11-86).
 * @param ticketDir the run's ticket folder
 * @param read reads the text of the setting's copy at a path
 */
export function prReviewSetting(ticketDir: string, read: (path: string) => string = (p) => readFileSync(p, "utf8")): { skill: string | null; problem?: string } {
  const file = join(ticketDir, PR_REVIEW_FILE);
  try {
    const skill = JSON.parse(read(file)) as unknown;
    return typeof skill === "string" && skill !== "" ? { skill } : { skill: null, problem: `${file} names no skill` };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { skill: null };
    return { skill: null, problem: `${file} cannot be read` };
  }
}

/**
 * The connector tool names a publish run may call, from the board's publish mark beside the outcome file, or null when there is no mark, or
 * none it can read: then the run is no publish run.
 * @param ticketDir the run's ticket folder
 */
export function publishConnectors(ticketDir: string): RegExp[] | null {
  const file = join(ticketDir, PUBLISH_FILE);
  if (!existsSync(file)) return null;
  try {
    const { connectors } = JSON.parse(readFileSync(file, "utf8")) as { connectors?: unknown };
    return Array.isArray(connectors) ? connectors.map((pattern) => new RegExp(String(pattern))) : null;
  } catch {
    return null;
  }
}

/**
 * The pull requests a review run may mark ready, from the board's review mark beside the outcome file. None when there is no mark, or none it can read.
 * @param ticketDir the run's ticket folder
 */
export function approvedPulls(ticketDir: string): string[] {
  const file = join(ticketDir, REVIEW_FILE);
  if (!existsSync(file)) return [];
  try {
    const prs = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return Array.isArray(prs) ? prs.map((pr) => String((pr as { url?: unknown })?.url ?? "")).filter((url) => url !== "") : [];
  } catch {
    return [];
  }
}

/**
 * The file a write tool names, resolved as the disk resolves it: `~` expanded and the directory's symbolic links followed, so a link into the bin directory is that file.
 * @param path the path the write tool names
 * @param real resolves the real path of a directory
 */
export function resolveWritePath(path: string, real: (path: string) => string = realpathSync): string {
  const expanded = path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
  const full = resolve(expanded);
  try {
    return join(real(dirname(full)), basename(full));
  } catch {
    return full;
  }
}

/**
 * The host's own programs a worker may not write, from the pool's copy beside the outcome file. Without a readable copy, the default bin directory's two programs are protected
 * all the same, and the note says so. The hook cannot see a test that writes these files, so this is defence in depth: the guarded writer (`writeGhWrapper`) is what keeps a test from writing them.
 * @param ticketDir the run's ticket folder
 */
export function protectedFiles(ticketDir: string): { paths: string[]; note?: string } {
  const file = join(ticketDir, PROTECTED_FILE);
  const fallback = protectedPaths(defaultBinDir(homedir()));
  const named = (paths: string[]) => ({ paths: paths.map((path) => resolveWritePath(path)) });
  try {
    const paths = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (Array.isArray(paths) && paths.every((path) => typeof path === "string")) return named(paths);
    return { ...named(fallback), note: `ticket:hook: ${file} is not a list of paths, so the default bin directory's programs are protected.` };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { ...named(fallback), note: `ticket:hook: ${file} is missing, so the default bin directory's programs are protected.` };
    return { ...named(fallback), note: `ticket:hook: could not read ${file}, so the default bin directory's programs are protected.` };
  }
}

/**
 * The connector tool names this machine allows, from the copy of `tickets.connectors` beside the outcome file. None when there is no copy, so
 * every connector is refused. A copy it cannot read is reported and allows none. A connector is refused unless `tickets.connectors` names it: a machine whose tickets live in Linear names
 * Linear's reads, so its worker can read a ticket's parent and blockers there.
 * @param ticketDir the run's ticket folder
 * @param read reads the text of the connectors' copy at a path
 */
export function machineConnectors(ticketDir: string, read: (path: string) => string = (p) => readFileSync(p, "utf8")): { connectors: readonly RegExp[]; note?: string } {
  const file = join(ticketDir, CONNECTORS_FILE);
  try {
    return { connectors: (JSON.parse(read(file)) as string[]).map((pattern) => new RegExp(pattern)) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { connectors: [] };
    return { connectors: [], note: `ticket:hook: could not read ${file}, so every connector is refused.` };
  }
}

/**
 * This machine's refusals, from the copy of `tickets.deny` beside the outcome file. None when there is no copy. A copy it cannot read is
 * reported and skipped, so the built-in refusals still apply.
 * @param ticketDir the run's ticket folder
 * @param read reads the text of the refusals' copy at a path
 */
export function machineRefusals(ticketDir: string, read: (path: string) => string = (p) => readFileSync(p, "utf8")): { refusals: readonly Refusal[]; note?: string } {
  const file = join(ticketDir, DENY_FILE);
  try {
    const rules = JSON.parse(read(file)) as DenyRule[];
    return { refusals: rules.map(({ pattern, reason, readsCalls }) => ({ pattern: new RegExp(pattern), why: reason, ...(readsCalls && { readsCalls }) })) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { refusals: [] };
    return { refusals: [], note: `ticket:hook: could not read ${file}, so only the built-in refusals apply.` };
  }
}

/**
 * The PreToolUse verdict for one tool call. `machine` holds this machine's own Bash refusals, after the built-in ones, and `connectors` the
 * connector tool names it allows. `approved` names the pull requests a review run may mark ready, by URL: none for any other run. `publish`
 * holds the connector tool names a publish run may call as well, and is null for any other run, which may not announce a pull request. `ready` is
 * true for a run on a machine with `tickets.drafts: false`, which may open its pull request ready rather than as a draft. PURE.
 */
/** What a tool's verdict is asked for: the machine's own refusals and allowed connectors, the run's kind and grants, and the pull requests and programs its calls may touch. */
type ToolVerdictOptions = {
  /** This machine's own Bash refusals, after the built-in ones. */
  machine?: readonly Refusal[];
  /** The connector tool names this machine allows. */
  connectors?: readonly RegExp[];
  /** A new-ticket run: it may call only the allowed connectors that only read the tracker, and the filing tools the board granted it. */
  writer?: boolean;
  /** The filing tools the board granted a new-ticket run, by name. */
  grants?: readonly string[];
  /** What the tracker plugins declare a new-ticket run files with: every tracker plugin of the registry's catalog when absent. */
  trackers?: readonly TrackerWriting[];
  /** The keys the run has created so far, from its record; null when the record cannot be read. */
  created?: readonly string[] | null;
  /** The UUIDs of the tickets in `created` whose creation answered with one. */
  createdIds?: readonly string[];
  /** The renamed tools of the trackers: every tracker plugin of the registry's catalog when absent. */
  renamed?: RenamedTools;
  /** The pull requests a review run may mark ready, by URL. */
  approved?: readonly string[];
  /** The connector tool names a publish run may call, or null for a run that is no publish run. */
  publish?: readonly RegExp[] | null;
  /** The skills only a publish run may run: every publisher plugin of the registry's catalog declares them when absent. */
  publisherSkills?: readonly string[];
  /** A run on a machine with `tickets.drafts: false` may open its pull request ready, and mark its own pull requests ready (A11-358). */
  ready?: boolean;
  /** The pull requests this run opened, by URL, from the hook's own record: a `drafts: false` run may mark these ready. */
  opened?: readonly string[];
  /** The host's own programs a worker may not write, by path. */
  hostPrograms?: readonly string[];
  /** The repository's default branch, read when a pull request command names a `--base` (HEY-184); `main` when absent. */
  defaultBranch?: () => string;
  /** The run's ticket folder, by which a board file's real place is told. */
  ticketDir?: string;
  /** The directory the command runs in. */
  cwd?: string;
};

export function toolVerdict(toolName: string, input: Record<string, unknown>, options: ToolVerdictOptions = {}): HookResult {
  if (toolName.startsWith("mcp__")) return mcpToolVerdict(toolName, input, options);
  if (toolName === "Skill") return skillVerdict(input, options);
  const keyed = KEY_READERS[toolName];
  if (keyed !== undefined && namesKeyFile(String(input[keyed] ?? ""))) return refuse(BOARD_KEY_REFUSAL.why);
  if (FILE_TOOLS.has(toolName)) return fileVerdict(input, options);
  if (toolName !== "Bash") return ALLOW;
  return bashVerdict(input, options);
}

/**
 * The verdict on the `mcp__` tool `toolName`, called with `input`: a board MCP tool is refused, a filing tool is the new-ticket run's to file with when `options` granted it, and the rest only the connectors `options` allows may call.
 * A renamed tool is judged under the name it stands for (HEY-285), and a refusal names the tool that was called.
 */
function mcpToolVerdict(toolName: string, input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  const { connectors = [], writer = false } = options;
  if (isBoardMcpTool(toolName)) return refuse(`${toolName} is refused: ${BOARD_MCP_WHY}`);
  const judged = judgedName(toolName, input, options.renamed ?? trackerRenamedTools());
  if ("refusal" in judged) return refuse(judged.refusal);
  const { name } = judged;
  const writings = options.trackers ?? trackerWritings();
  const filed = writings.find(({ filingTools }) => new RegExp(filingTools).test(name));
  if (filed !== undefined) return writer ? writerFiling({ called: toolName, name, input }, options, writings) : refuse(filingRefusal(filed.label));
  if (writer) return connectors.some((pattern) => pattern.test(name)) && READ_ONLY_CONNECTOR.test(name) ? ALLOW : refuse(`${toolName} may not be called by a new-ticket run: it reads the tracker, and creates nothing but the ticket it files and that ticket's plan`);
  const allowed = [...connectors, ...(options.publish ?? [])];
  return allowed.some((pattern) => pattern.test(name)) ? ALLOW : refuse(`${toolName} is a connector this machine's tickets.connectors does not allow`);
}

/** The verdict on the `Skill` tool called with `input`: a publisher skill that is no publish run in `options` may run is refused, announcing a pull request being the person's. */
function skillVerdict(input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  const { publish = null } = options;
  const skill = String(input.skill ?? input.name ?? "");
  const refused = publish === null && (options.publisherSkills ?? publisherSkills()).some((name) => skill.includes(name));
  return refused ? refuse(`the ${skill} skill is refused: announcing a pull request is the person's`) : ALLOW;
}

/** The verdict on a file tool called with `input`: a write to a marked file, or to one of the host's programs `options` names, is refused. */
function fileVerdict(input: Record<string, unknown>, options: ToolVerdictOptions): HookResult {
  const file = String(input.file_path ?? input.notebook_path ?? "");
  if (MARK_REFUSAL.pattern.test(file)) return refuse(MARK_REFUSAL.why);
  return (options.hostPrograms ?? []).includes(file) ? refuse(`${file} is the host's program, which a worker may not write`) : ALLOW;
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

/** Whether a refusal holds `command`: by its own `holds` when it has one. Else its pattern is matched against each call the command runs when it says it reads calls (and the whole text when the reader is not sure of them), and against the whole text otherwise. */
function refuses(command: string): (refusal: Refusal) => boolean {
  const reading = readCommand(command);
  return ({ pattern, readsCalls, holds }) => {
    if (holds !== undefined) return holds(command, reading);
    return readsCalls ? mayRun(command, reading, { call: (call) => pattern.test(call), text: pattern }) : pattern.test(command);
  };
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
  const stacked = /(?:--base|-B)/.test(command) ? commandBaseRefusal(command, options.defaultBranch?.() ?? "main") : null;
  if (stacked !== null) return refuse(stacked);
  const unattendable = ciWaitRefusal(command) ?? zshSyntaxRefusal(command);
  return unattendable === null ? null : refuse(`refused, because ${unattendable}: ${command.split("\n")[0].slice(0, 120)}`);
}

/**
 * Marking a pull request ready is the person's, until they approve it on the board: then a review run may mark the pull requests they
 * approved, each named by its URL, and never undo one. On a machine with `tickets.drafts: false` (`ready`) there is no draft to approve, so a run may mark its OWN pull requests
 * ready (A11-358): the one of its branch, with no argument, and any it opened, by the URL its creating command printed (`opened`). A number or a branch names a pull request the hook cannot tie to the run, so it is refused.
 * @param approved the URLs of the pull requests the person approved for a review run
 */
function readyRefusal(approved: readonly string[]): Refusal {
  const why = "marking a pull request ready is the person's, except a review run's own approved pull requests, by URL";
  return refusalOfReady({ pattern: readyPattern(approved, ""), why }, (call) => namesOneOf(call, approved));
}

/** The `refusal` of each `gh pr ready` the command runs that `isAllowed` does not let through, and of its `pattern` in the text of a command the reader is not sure it followed (HEY-332). */
const refusalOfReady = (refusal: Refusal, isAllowed: (call: ReadyCall) => boolean): Refusal =>
  ({ ...refusal, holds: (command, { sure }) => readyCallsOf(command).some((call) => !isAllowed(call)) || (!sure && refusal.pattern.test(command)) });

/** Whether a call with these `operands` and `options` names one pull request, by one of the URLs `allowed`, and does not turn it back into a draft. */
function namesOneOf({ operands, options }: ReadyCall, allowed: readonly string[]): boolean {
  return operands.length === 1 && allowed.includes(operands[0]) && !options.some((option) => option.startsWith("--undo"));
}

/** The text refusal of `gh pr ready` for any pull request but those whose URLs are `allowed`, and of `--undo` always. `unlessBare` is a lookahead that lets a command with no argument through. */
function readyPattern(allowed: readonly string[], unlessBare: string): RegExp {
  const named = allowed.length === 0 ? "" : `(?![^\\n;&|]*(?:${allowed.map(escapeRegExp).join("|")})(?![\\w/]))`;
  return new RegExp(`\\bgh\\s+pr\\s+ready\\b${unlessBare}${named}|\\bgh\\s+pr\\s+ready\\b[^\\n;&|]*--undo\\b`);
}

/**
 * {@link readyRefusal} on a machine with `tickets.drafts: false`: the pull requests the person approved and those the run `opened` may be marked ready by URL, and so may the one of the run's branch, named by no argument (A11-358).
 * @param approved the URLs of the pull requests the person approved
 * @param opened the URLs of the pull requests this run opened
 */
function ownReadyRefusal(approved: readonly string[], opened: readonly string[]): Refusal {
  const allowed = [...approved, ...opened];
  const why = "marking a pull request ready is the person's, except the run's own: `gh pr ready` with no argument, or with the URL of a pull request this run opened; a number or a branch names none the hook can tie to the run";
  return refusalOfReady({ pattern: readyPattern(allowed, NO_ARGUMENT), why }, (call) => isBare(call) || namesOneOf(call, allowed));
}

/** Whether a call with these `operands` and `options`, `fed` by no other program, names no pull request and no repository: it marks the one of the run's branch. */
function isBare({ operands, options, fed }: ReadyCall): boolean {
  return operands.length === 0 && !fed && !options.some((option) => /^(?:-R|--repo|--undo)/.test(option));
}

/**
 * A write to one of the host's programs (A11-84): a shell command that writes a path naming one, with its write verb before it. The path is matched as the command
 * names it: absolute, or under `~` or `$HOME`. A read of it (`cat`, `grep`, `ls`) and a longer name (`gh-real`, `agent-org-tickets`) are not a write to it. A verb counts only at the head of
 * a command, so `grep install ~/.local/bin/gh` is a read. `cp`, `mv`, `install` and `ln` write their last argument, so a protected path as their source is a read.
 * @param paths the host's programs, as the pool names them
 */
function protectedWriteRefusal(paths: readonly string[]): Refusal {
  const home = homedir();
  const names = paths.flatMap((path) => path.startsWith(`${home}/`)
    ? [escapeRegExp(path), escapeRegExp(`~${path.slice(home.length)}`), escapeRegExp(`$HOME${path.slice(home.length)}`)] : [escapeRegExp(path)]);
  const named = names.length === 0 ? "(?!)" : `(?:${names.join("|")})(?![\\w.-])`;
  const head = String.raw`(?:^|[;&|(\n]|\$\()\s*(?:sudo\s+)?`;
  const lastArgument = String.raw`\s*(?=[;&|)\n]|$)`;
  const alternatives = [
    String.raw`${head}(?:cp|mv|install|ln)\b[^\n;&|]*\s${named}${lastArgument}`,
    String.raw`${head}(?:rm|chmod|truncate|tee)\b[^\n;&|]*${named}`,
    String.raw`${head}sed\s+-i\b[^\n;&|]*${named}`,
    String.raw`\bdd\b[^\n;&|]*\bof=${named}`,
    String.raw`>>?\s*${named}`,
  ];
  return { pattern: new RegExp(alternatives.join("|")),
    why: `${paths.join(", ")} ${paths.length === 1 ? "is" : "are"} the host's ${paths.length === 1 ? "program" : "programs"}, which a worker may not write` };
}

/**
 * A filing call from a new-ticket run (A11-135): only a tool the board granted, and only the creation the run needs. A creation is one with none of the
 * tracker's `refusedInputs`, which would update a ticket or write on another. An attachment names a ticket this run created, by key or by UUID. A run's
 * record it cannot read refuses the call, since the check could not be made. PURE.
 * @param call the filing call: the tool as it was named, its tool name, and its input
 * @param call.called the tool as the run called it
 * @param call.name the tool's name, once renamed tools are judged under the name they stand for
 * @param call.input the tool's input
 * @param run the run's grants, the record of the tickets it created, and its other options
 * @param writings the filing contracts of the trackers
 */
function writerFiling(call: Readonly<{ called: string; name: string; input: Record<string, unknown> }>, run: ToolVerdictOptions, writings: readonly TrackerWriting[]): HookResult {
  const { called, name, input } = call;
  const { grants = [], created = [], createdIds = [] } = run;
  const writing = writings.find(({ createTool, attachTools }) => createTool === name || attachTools.includes(name));
  if (!grants.includes(name) || writing === undefined) return refuse(`${called} is not a tool the board granted this new-ticket run: it creates and attaches only with the tools its brief names, and with none when the board files its tickets`);
  if (created === null) return refuse(`${CREATED_FILE} cannot be read, so ${called} cannot be checked against the tickets this run created`);
  if (name === writing.createTool) {
    const refused = writing.refusedInputs.find(({ input: path }) => inputValues(input, path).length > 0);
    if (refused !== undefined) return refuse(`${called} ${refused.refusal}`);
    if (created.length >= MAX_CREATED) return refuse(`this run has already created ${MAX_CREATED} tickets, the most a new-ticket run may create`);
    return ALLOW;
  }
  const issue = ticketNamed(input[writing.attachTicketInput]);
  return [...created, ...createdIds].includes(issue) ? ALLOW : refuse(`${called} names ${issue || "no ticket"}, which this run did not create: a new-ticket run attaches only to a ticket it created`);
}

/** The ticket an attach call names by its input `value`: the key or UUID itself, or the `id` a renamed tool's object holds; empty when it names none. */
function ticketNamed(value: unknown): string {
  return String((typeof value === "object" && value !== null ? (value as { id?: unknown }).id : value) ?? "");
}

/**
 * The PostToolUse verdict for a creation a new-ticket run made (A11-135). The ticket the tracker answered with is appended to the record beside the outcome
 * file, which the board checks the outcome's keys against and the PreToolUse hook counts. An answer with no key leaves a line that makes the record
 * unreadable, so no second ticket is filed (HEY-285), and is refused out loud with the answer's start; so is a record that cannot be written. A call that
 * is not a creation by a new-ticket run is ignored.
 * @param ticketDir the run's ticket folder
 * @param toolName the tool that ran
 * @param response the tool's answer
 * @param writings the filing contracts of the trackers, the registry's by default
 */
export function recordCreated(ticketDir: string, toolName: string, response: unknown, writings: readonly TrackerWriting[] = trackerWritings()): HookResult {
  const name = standsFor(toolName, trackerRenamedTools());
  const writing = writings.find(({ createTool }) => createTool === name);
  if (writing === undefined || !existsSync(join(ticketDir, WRITER_FILE))) return ALLOW;
  const ticket = createdTicketOf(response, writing.createdKey);
  const unwritten = appendCreated(ticketDir, ticket);
  if (unwritten !== null) return refuse(unwritten);
  return ticket === null ? refuse(unreadCreation(response)) : ALLOW;
}

/** Appends `ticket`, or the line of one whose key could not be read, to the record in `ticketDir`: null, or why it could not be written. */
function appendCreated(ticketDir: string, ticket: CreatedTicket | null): string | null {
  try {
    appendFileSync(join(ticketDir, CREATED_FILE), ticket === null ? UNREAD_CREATION_LINE : createdLine(ticket.identifier, ticket.id));
    return null;
  } catch (err) {
    return `${ticket?.identifier ?? "a ticket"} was created, but ${CREATED_FILE} cannot be written (${firstLine(err)}), so the board cannot show it`;
  }
}

/** The refusal of a creation whose `response` names no key: it quotes the start of it, so the run's log shows the shape that could not be read. */
function unreadCreation(response: unknown): string {
  const answer = (JSON.stringify(response) ?? "").slice(0, UNREAD_ANSWER_CHARS);
  return `the ticket was created, but its key is not in the result, so it is not recorded and this run may create no more: look it up in the tracker, and do not create it again. The result begins: ${answer}`;
}

/** How much of a creation's answer {@link unreadCreation} quotes. */
const UNREAD_ANSWER_CHARS = 300;

/**
 * The filing tools the board granted a new-ticket run, from its mark beside the outcome file: none where the mark names none or cannot be read. PURE over `read`.
 * The registry is read only for a run whose mark names tools, so every other tool call costs the hook nothing of it.
 * @param ticketDir the run's ticket folder
 * @param read reads the text of the mark at a path
 * @param writings the filing contracts of the trackers, the registry's by default
 */
export function writerGrants(ticketDir: string, read: (path: string) => string = (p) => readFileSync(p, "utf8"), writings?: readonly TrackerWriting[]): string[] {
  try {
    const { tools } = JSON.parse(read(join(ticketDir, WRITER_FILE))) as { tools?: unknown };
    const granted = Array.isArray(tools) && tools.length > 0 ? grantable(writings ?? trackerWritings()) : [];
    return Array.isArray(tools) ? tools.filter((tool): tool is string => granted.includes(tool as string)) : [];
  } catch {
    return [];
  }
}

/** What the hook says when a command that creates a pull request printed no line holding only an address (A11-550): the board watches only an address it read. */
const UNREAD_ADDRESS = "ticket:hook: a command that creates a pull request ran, but its address is not on a line of its own in what it printed (it may have failed, or its output may have been cut short), so the board does not watch one it opened: name it in your outcome";

/**
 * The PostToolUse verdict for a Bash command that opened a pull request (A11-358): the address it printed is appended to the record beside the outcome file, which the board reads so the pull request is the run's and is watched, and which lets a
 * `drafts: false` run mark it ready by that address. A command that opens none is ignored. A record that cannot be written is said out loud, since the board would not watch a pull request it does not know of; the call itself is not undone.
 * @param ticketDir the run's ticket folder
 * @param toolName the tool that ran
 * @param input the tool's input
 * @param response the tool's answer
 */
export function recordOpened(ticketDir: string, toolName: string, input: Record<string, unknown>, response: unknown): HookResult {
  if (toolName !== "Bash") return ALLOW;
  const command = String(input.command ?? "");
  const pull = createdPullOf(command, response);
  if (pull === null) return createsPull(command) ? { code: 0, say: [UNREAD_ADDRESS] } : ALLOW;
  try {
    recordOpenedPull(ticketDir, pull);
  } catch (err) {
    return refuse(`${pull.url} was opened, but ${OPENED_FILE} cannot be written (${firstLine(err)}), so the board will not watch it: name it in your outcome`);
  }
  return ALLOW;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  let stdin = "";
  try {
    stdin = readFileSync(0, "utf8");
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // no stdin reads as an empty payload
  }
  const { code, say } = main(stdin, process.argv.slice(2));
  if (say.length > 0) process.stderr.write(`${say.join("\n")}\n`);
  process.exit(code);
}
