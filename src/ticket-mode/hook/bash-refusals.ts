/**
 * The Bash refusals that keep a worker off the board's own files, keys, routes and the host's programs: each one a pattern and the reason it says.
 */
import { homedir } from "node:os";
import { basename } from "node:path";

import { escapeRegExp } from "../../lib/text/escape-regexp.ts";
import { AGENT_REQUESTS_FILE } from "../board-filing/agent-filing/agent-requests.ts";
import { HELD_FILE } from "../board-filing/held/held.ts";
import { MARKS_FILE } from "../board-filing/held/marks.ts";
import { FILING_LEDGER_FILE } from "../board-filing/ledger.ts";
import { DECISIONS_ROUND_FILE } from "../decisions/decisions-files.ts";
import { IDLE_FILL_FILE } from "../idle-fill/ledger.ts";
import { OPERATOR_LEDGER_FILE } from "../operator/ledger.ts";
import { CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE } from "../plan-claims/path-claims.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE } from "../pull-opening/local-review-record.ts";
import { boardKeyPath } from "../remote-access/board-key.ts";
import { MOVED_TICKETS_FILE } from "../repo-holds/move-record.ts";
import { UNCONFIRMED_MOVES_FILE } from "../repo-holds/unconfirmed-moves.ts";
import { CAP_PLANNER_FILE } from "../round-limits/cap-files.ts";
import { CYCLE_PLANNER_FILE } from "../round-limits/cycle-files.ts";
import { STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "../round-limits/standoff-files.ts";
import { FILING_FILE } from "../run-filing/file.ts";
import { CREATED_FILE } from "../run-filing/writer/created-tickets.ts";
import { canWriteBoardFile, namesPattern } from "../shell-reading/board-file-writes.ts";
import type { RunPlace } from "../shell-reading/board-file-writes.types.ts";
import { ASKED_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, HELD_PULLS_FILE, LEFTOVERS_FILE, OPENED_FILE, PUBLISH_FILE, READY_FILE, RELEASED_FILE,REVIEW_FILE, STALE_OUTCOME_FILE, STOP_ACTIVE_FILE, TALK_FILE, WAITING_FILE, WRITER_FILE } from "../worker-files/worker-files.ts";
import type { Refusal } from "./refusal.types.ts";

/**
 * Each command a ticket-mode worker may not run, and why, matched against the Bash tool's whole command line. A worker ends at its draft pull request, so merging,
 * reviewing and the other commands here are the person's. A run's pull request never joins a stack, since GitHub will not auto-merge a stacked pull request.
 */
export const BASH_REFUSALS: readonly Refusal[] = [
  { pattern: /\bgh\s+pr\s+(merge|review)\b/, why: "merging and reviewing are the person's" },
  { pattern: /--add-reviewer\b|--reviewer\b/, why: "requesting a review is the person's" },
  { pattern: /\bgh\s+workflow\s+run\b/, why: "running a workflow is the person's" },
  { pattern: /\bgit\s+push\b[^\n;&|]*(\s--force(-with-lease)?\b|\s-f\b|\s\+\S)/, why: "a force push rewrites what someone may have read" },
  { pattern: /\bassumego\b/, why: "it prints credentials into the session" },
  { pattern: /\bgh\s+stack\b|\bgh\s+extension\s+exec\s+stack\b|\bgh-stack\b/,
    why: "a run's pull request is based on the default branch, and a stack is never opened: GitHub will not auto-merge a stacked pull request (HEY-184)" },
];
/**
 * The review, publish, writer and ready marks are the board's: a worker that wrote one would lift a refusal. So are a grill run's question and its moved
 * outcome: a worker that wrote them would answer its own question (A11-129). The record of a new-ticket run's created tickets is the hook's own, so
 * a run could not write in a key it did not create (A11-135). The stale mark and the stop hook's own file are the board's too (A11-152): a worker that
 * wrote the first could refuse its own outcome, and one that wrote the second could hold the board off its question. A planning run's list of the pull requests its plan must name and the mark of
 * its one automatic retry are the board's (A11-207): a planner that wrote the first could lift its own check, and one that wrote the second could skip the retry. The same goes for the list of paths other
 * tickets hold and the mark of the retry made for a folder claim (A11-212). The local review's mark and its record are the pool's and `ticket:review-local`'s (A11-440): a worker that wrote either could lift `pr:open`'s check. The filing ledger is the board's (A11-554): a worker that wrote it could lift its own findings' dedupe and spend the day's cap. So are the held filings and the person's marks on them (HEY-160): a worker that wrote either could release its own finding past the cap, or dismiss another's.
 */
const BOARD_FILES: readonly string[] = [REVIEW_FILE, PUBLISH_FILE, WRITER_FILE, READY_FILE, OPENED_FILE, HELD_PULLS_FILE, WAITING_FILE, ASKED_FILE, CREATED_FILE, STALE_OUTCOME_FILE, STOP_ACTIVE_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, CLAIMS_GIVEN_FILE, CLAIMS_RETRIED_FILE, TALK_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE, CAP_PLANNER_FILE, CYCLE_PLANNER_FILE, FILING_FILE, DECISIONS_ROUND_FILE, LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE, FILING_LEDGER_FILE, HELD_FILE, MARKS_FILE, AGENT_REQUESTS_FILE, IDLE_FILL_FILE, LEFTOVERS_FILE, OPERATOR_LEDGER_FILE, UNCONFIRMED_MOVES_FILE, RELEASED_FILE, MOVED_TICKETS_FILE];
export const MARK_REFUSAL: Refusal = { pattern: namesPattern(BOARD_FILES),
  why: `${BOARD_FILES.join(", ")} are the board's to write; a command may read or mention them, and an edit script that is refused can be done with the Edit tool. The board's own database in its tickets folder is the board's alone, and is read with \`sqlite3 -readonly\`, or for a run log with \`atomaut ticket:run-log\`` };

/** {@link MARK_REFUSAL} of a Bash command run at `place`: a write is refused, and a mention is not (`board-file-writes.ts`). */
export const boardFileWriteRefusal = (place: RunPlace): Refusal => ({ ...MARK_REFUSAL, holds: (command, { sure }) => canWriteBoardFile(command, { files: BOARD_FILES, sure, place }) });
/**
 * The board's key and its queue actions are a person's (A11-250). The server's one boundary is the key, and a run is the same Unix user as the file that holds it: a run that read the key could call the answer route
 * and write a decision into its own ticket, which only a person's answer may do. So no run names the key's file in a command or opens it with a file tool, and none names a queue action route (`/api/queue/<key>/<verb>`) or a tracker write route (`/api/tracker/...`, A11-476: a run never calls these routes, and the board files a worker's findings for it from `found-on-path.json`, A11-554; A11-507 adds `unlink`, HEY-138 `move`). An After-merge check's `check-now` route is refused with them (HEY-469). The read of a ticket's text (`/api/tracker/<KEY>/text`, A11-507) writes nothing and is let through.
 */
const KEY_FILE = basename(boardKeyPath(""));
export const BOARD_KEY_REFUSAL: Refusal = { pattern: new RegExp(String.raw`(?<![\w.-])${escapeRegExp(KEY_FILE)}(?![\w.-])`),
  why: `the board's key (${KEY_FILE}) is the person's: a run may not name it, and the board's API answers only to it` };
export const BOARD_ROUTE_REFUSAL: Refusal = { pattern: /\/api\/queue\/[^\s/'"]+\/[a-z-]+|\/api\/tracker\/(?:tickets\b|[^\s/'"]+\/(?:comment|state|link|unlink|move)\b)|\/api\/after-merge\/[^\s/'"]+\/[^\s/'"]+\/check-now(?![\w.-])/,
  why: "the board's queue actions and tracker writes are the person's, and the answer and decision routes alone write a ticket's Decisions; so is the check_now route of an After-merge check" };
/** The board's pull request routes (A11-477, A11-506, HEY-5): a run never reads a pull request through the person's key, nor closes, arms or reviews one. Only these paths, so a repository's own `api/pulls/` files are let through. */
export const BOARD_PULL_ROUTE_REFUSAL: Refusal = { pattern: /\/api\/pulls\/(?:record|unqueued|close|arm|disarm|rerun|rebase|review|follow|followed|hold|release)(?=[?#'"\s\\]|$)/, why: "the board's pull request routes are the person's: a run never closes, arms, reruns, rebases, reviews, follows, holds or releases a pull request through the board" };
/** A board route path of `routes` (an alternation), called at an address as {@link BOARD_HOST_ROUTE_REFUSAL} says. PURE. */
const calledRoute = (routes: string): RegExp => new RegExp(String.raw`(?::\d+|:\$\{?\w+\}?|localhost|127\.0\.0\.1)\/api\/(?:${routes})(?=[?#'"\s\\]|$)`);
/**
 * The board's log, host, pane, run changes, monitoring errors, stored lines, monitoring read and retro routes (A11-478, A11-479, HEY-289, HEY-440, HEY-582; a run reads the errors with `atomaut errors`, another host's lines with `atomaut ticket:journal`, log lines and figures with `atomaut monitoring` and the retro with `atomaut retro`): read only, but every route in `mcp-routes.ts` is the person's. Only these paths called at an address, after a port (`:4747`, `:$PORT`, `:${PORT}`) or
 * `localhost`/`127.0.0.1`, and ended by a query, a quote, a space or the line's end: a repository's own `api/host.ts`, `api/pane.ts` or `api/board-log/` files, and a commit message, grep or folder that names the path, are let through.
 */
export const BOARD_HOST_ROUTE_REFUSAL: Refusal = { pattern: calledRoute(String.raw`board-log|host|pane|monitoring\/(?:errors|journal|read)|run-changes|retro|retro\/news`),
  why: "the board's log, host and pane routes are the person's: a run reads the board through its own brief, never through the person's key, and the monitoring store's errors with `atomaut errors`, its log lines and figures with `atomaut monitoring`, its stored lines with `atomaut ticket:journal`, the retro with `atomaut retro`" };
/**
 * The page's address on the board and the page's pairing code (A11-480), called at an address as above: a code pairs a browser as the person, and only the key's holder mints one. A repository's own `api/pair-code.ts`
 * and a commit message that names either path are let through. `BOARD_KEY_REFUSAL` already keeps the key from a run; this refuses the call itself.
 */
export const BOARD_PAIR_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("page-address|pair-code"),
  why: "the board's page address and pairing code routes are the person's: a code pairs a browser as the person, and only they mint one" };
/**
 * A host setting's read and set and the host's doctor (A11-504), called at an address as above: the settings name the host's key paths and a set rewrites `host.json`, so they are the person's. A repository's own
 * `api/doctor.ts` or `api/settings/` files, and a commit message that names a path, are let through.
 */
export const BOARD_SETTINGS_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("settings/(?:keys|set)|doctor"),
  why: "the board's setting and doctor routes are the person's: a run never reads or changes the host's settings through the person's key" };
/**
 * A repository's file read through the board (A11-505), called at an address as above: it reads as the workers' GitHub identity with the person's key, so it is the person's. A run reads its own checkout. A repository's own
 * `api/repo-file.ts` and a commit message that names the path are let through.
 */
export const BOARD_REPO_FILE_ROUTE_REFUSAL: Refusal = { pattern: calledRoute("repo-file"),
  why: "the board's repository file route is the person's: a run reads its own checkout, never a repository through the person's key" };
/**
 * The held filings' routes (HEY-160), called at an address as above: a release files a finding past the daily cap and a dismissal drops one, so they are the person's, and a run reads the findings it wrote from its own folder. A repository's
 * own `api/filings.ts` and a commit message that names a path are let through.
 */
export const BOARD_FILINGS_ROUTE_REFUSAL: Refusal = { pattern: calledRoute(String.raw`filings(?:\/(?:release|dismiss|merge|reopen))?`),
  why: "the board's held filings routes are the person's: a run never lists, releases, dismisses, merges or reopens them, and the board files its findings for it" };

/** The tools that open a file by its path, and the input that names it: a run may not open the board's key with any of them. */
export const KEY_READERS: Readonly<Record<string, string>> = { Read: "file_path", Grep: "path", Write: "file_path", Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path" };
/** Whether `path` is the board's key file. PURE. */
export const isKeyFile = (path: string): boolean => basename(path) === KEY_FILE;
/** The commands that install the host's programs, which write its `gh` wrapper and launcher: the host's to run (A11-84, HEY-400). */
export const HOST_INSTALL_REFUSAL: Refusal = { pattern: /(?:\b(?:pnpm|atomaut)\s+(?:run\s+)?|^\s*)host:install\b|\bhost:check\b[^\n;&|]*--install\b|\bhost-units(?:-cli)?\.ts\b[^\n;&|]*--install\b|\bhost(?:Identity|Units)Install\s*\(|(?:\b(?:atomaut|bin\.ts|pnpm(?:\s+run)?)\s+|^\s*)tool:check\b[^\n;&|]*--fix\b|\bnode\b[^\n;&|]*\bhost-tool-cli\.ts\b[^\n;&|]*--fix\b|\b(?:atomaut|bin\.ts)\s+doctor\b(?![^\n;&|]*--dry-run)[^\n;&|]*--fix\b/,
  why: "installing the host's programs is the host's: `host:install` writes its gh wrapper and launcher, and `tool:check --fix` and `doctor --fix` the wrapper" };
/**
 * A write to one of the host's programs (A11-84): a shell command that writes a path naming one, with its write verb before it. The path is matched as the command
 * names it: absolute, or under `~` or `$HOME`. A read of it (`cat`, `grep`, `ls`) and a longer name (`gh-real`, `agent-org-tickets`) are not a write to it. A verb counts only at the head of
 * a command, so `grep install ~/.local/bin/gh` is a read. `cp`, `mv`, `install` and `ln` write their last argument, so a protected path as their source is a read.
 * @param paths the host's programs, as the pool names them
 */
export function protectedWriteRefusal(paths: readonly string[]): Refusal {
  const home = homedir();
  const names = paths.flatMap((path) => namesOf(path, home));
  const named = names.length === 0 ? "(?!)" : String.raw`(?:${names.join("|")})(?![\w.-])`;
  return { pattern: new RegExp(writePatterns(named).join("|")),
    why: `${paths.join(", ")} ${paths.length === 1 ? "is" : "are"} the host's ${paths.length === 1 ? "program" : "programs"}, which a worker may not write` };
}

function namesOf(path: string, home: string): string[] {
  return path.startsWith(`${home}/`) ? [escapeRegExp(path), escapeRegExp(`~${path.slice(home.length)}`), escapeRegExp(`$HOME${path.slice(home.length)}`)] : [escapeRegExp(path)];
}

function writePatterns(named: string): string[] {
  const head = String.raw`(?:^|[;&|(\n]|\$\()\s*(?:sudo\s+)?`;
  const lastArgument = String.raw`\s*(?=[;&|)\n]|$)`;
  return [
    String.raw`${head}(?:cp|mv|install|ln)\b[^\n;&|]*\s${named}${lastArgument}`,
    String.raw`${head}(?:rm|chmod|truncate|tee)\b[^\n;&|]*${named}`,
    String.raw`${head}sed\s+-i\b[^\n;&|]*${named}`,
    String.raw`\bdd\b[^\n;&|]*\bof=${named}`,
    String.raw`>>?\s*${named}`,
  ];
}
