// @ts-check

import { defaultCatalog, trackerRenamedTools } from "../../plugins/registry.ts";
import type { RenamedTools } from "../../plugins/renamed-tools.types.ts";
import { COMMANDS_BYTES } from "../run-scope/commands-limit.ts";

/** What a worker does when a skill its brief names is missing: a copy of the skill's files, read by hand, is not the skill and its helpers. */
export const MISSING_SKILL = "If a skill this brief names is not available in this session, write a `needs-human` outcome naming it, rather than following a copy of its files.";

/**
 * The one line on shell syntax (A11-509): Claude Code reads each command as bash, and on the agents host zsh runs it, so a command is written in syntax both read. A zsh-only form raises
 * Claude Code's parse-safety prompt, and `mapfile`, bash's, fails in zsh. The Bash hook refuses the zsh forms (`zsh-syntax.ts`).
 */
export const BOTH_SHELLS_LINE = "Claude Code checks each command as bash, and the shell that runs it may be zsh (it is on the agents host), so write plain syntax both read: no zsh-only forms such as `${(f)…}`, `${=…}`, `*(.)` or `=(…)`, and read a file list with `xargs -d '\\n' cmd < file` or `while IFS= read -r f; do …; done < file`, never `mapfile`, which zsh lacks.";

/**
 * A command that starts many processes is sized from the host's live budget and run under it (HEY-143): `budget run` waits for its share, names its scope after the run, so the board counts and learns it, and
 * holds it to that share of memory and some headroom (`jobserver/leased-command/command-cap.ts`, HEY-294).
 */
const HEAVY_COMMANDS_LINE = "**Heavy parallel commands** (readings, browser pools, test matrices, builds, anything that starts many processes): run `atomaut budget` first and size the pool from its answer, never from a fixed number. Run the command as `atomaut budget run --name=<what it is> -- <command>`, which waits until the host can take it, gives it `$ATOMAUT_BUDGET_JOBS` and `$ATOMAUT_BUDGET_MEMORY`, and returns its share when it ends. Pass `--jobs` when you know it, start no more than `$ATOMAUT_BUDGET_JOBS` (the board cuts the jobs you declare to what the host's memory and free cores hold, and says the number it allows on stderr; pass `--min-jobs=<n>` for a command that needs at least that many), and leave `--memory` out unless you know it: the board learns what a command takes by its repository and words, whatever `--name` you give it. Pass `--single` for a command that runs one process at a time, such as `python3 -m unittest` or `pnpm install`: it then holds one core, and the others stay free for other runs. Pass `--wide` for a test suite that a script or a shell starts: it starts all its workers, and gets more cores as they come free (a test run you name on the command line does so by itself). A command that grows well past the memory it was given is stopped, with the reason on stderr; run it again without `--memory`, since the next try is given more. Between batches, ask again and resize. A long command that works through many independent items can grow when the host turns calm: run it with `atomaut budget run --elastic`, have it run `atomaut budget share --running=<items under way> --jobs=<items not finished, at least 1>` when an item ends, at most once every 5 seconds, and start items only while fewer than the number it last printed are under way, even where that is above `$ATOMAUT_BUDGET_JOBS`. Under memory pressure the board may freeze your run until the host is calm. That is not a failure: carry on when it thaws.";

const COMMANDS_SHARE = `${COMMANDS_BYTES / 1024 ** 3} GiB`;

/**
 * What a run under the worker settings is told of the limit its bare commands share (HEY-612, `run-scope/commands-limit.ts`). A reviewer's brief has no such line: its whole scope is capped (HEY-610).
 */
export const BARE_COMMANDS_LINE = `**Bare commands share ${COMMANDS_SHARE}**: all the commands you and your subagents start without \`atomaut budget run\` share ${COMMANDS_SHARE} of memory, apart from your own. Exit code 137 or \`Killed\` means one outgrew it: start such a command under \`atomaut budget run --name=<what it is> --memory=<size, such as 8G> -- <command>\`, which gives it memory of its own. A typecheck or typed lint of a whole program, or a check that runs both, can outgrow the ${COMMANDS_SHARE}: run it that way.`;

/**
 * Where a worker searches (HEY-159): one run's `ugrep -rli` over the folder that holds every clone read gigabytes of captured pages for four minutes and held every other start. The data folders carry an `.ignore` that `rg` and Claude
 * Code's Grep read (`search-ignore.ts`); `ugrep` and `grep -r` read none, so the line asks for the worktree and the budget.
 */
export const SEARCHES_LINE = "**Searches**: search inside your own worktree, never the folder that holds the clones, the worktree root or your home. Data folders (`results/`, `captures/`, `*.har`) are left out of the results of `rg` and Claude Code's Grep. To look through a repository, use `git grep` or `git ls-files` in that one repository. A search that has to read the data folders goes through `atomaut budget run`. If the board says your search stalls the host's disk, stop it and search a narrower folder, and do the same after it stops a command that held the disk or CPU while others waited. The hook refuses a recursive search of those folders, the home folder's caches or a data folder at its top before it starts.";

/** How a run reads what failed and why (HEY-592), on the host that holds the store and on one that does not. */
export const MONITORING_LINE = "**Logs and figures**: to find the cause of an error, `atomaut errors` lists the units that failed or restarted and the errors that repeat, `atomaut monitoring logs [--host=] [--unit=] [--level=] [--match=] [--since=1h]` the stored log lines, and `atomaut monitoring figures --query=<MetricsQL>` the stored figures. All three only read, on whichever host you run: never ask a person to look a line up, and on a board with no monitoring store the command says so.";

/** How a run keeps a server longer than its session (HEY-261): A11-813's page server went down with a restart of its run, and the unit it made by hand then restarted 164 times with nobody to stop it. */
const TICKET_PROCESSES_LINE = "**A server or other process that must outlive this session** is started with `atomaut process start --name=<name> --limit=<30m|6h> [--port=<n>] [--health=<url>] -- <command>`, never with `nohup`, `&`, `setsid`, `systemd-run` or `run_in_background`. It belongs to your ticket: it survives a restart of your session, a change of model and a restart of the board, and the next session finds it with `atomaut process list`, and reads, restarts or stops it with `atomaut process log|restart|stop <name>`. The board stops it when the ticket ends or its limit passes, and a command that keeps failing is stopped after 4 tries and you are told. Stop it yourself when you no longer need it. It is not background work that wakes you, so it is no reason to write `working`.";

/** What an unattended run does with a command Claude Code would stop to ask a person about (A11-174, A11-209): the pool answers that prompt No, whether the main agent or one of its subagents raised it, so the command is written to raise none. */
export const STALLING_COMMANDS = "## Commands that stall an unattended run\n\nClaude Code still asks a person before some commands even with permissions bypassed, for example an `rm` on a path built from a variable that could be empty. Nobody answers on an unattended run. Always guard variable paths: `rm -rf \"${DIR:?}/x\"`, never `rm -rf $DIR/x`. The subagents you start inherit these rules, so tell them. Every delete names an explicit path guarded with `${VAR:?}`, never a bare `*` after `cd`. " + BOTH_SHELLS_LINE + "\n\n" + HEAVY_COMMANDS_LINE + "\n\n" + TICKET_PROCESSES_LINE + "\n\n" + MONITORING_LINE + "\n\n" + SEARCHES_LINE;

/** {@link STALLING_COMMANDS} for a run under the worker settings, whose bare commands share a limit. */
export const WORKER_STALLING_COMMANDS = `${STALLING_COMMANDS}\n\n${BARE_COMMANDS_LINE}`;

/**
 * The connectors section of the brief, or nothing when the machine's `connectors` allow none. It names the tools of the `renamed` table they let through.
 * @param connectors the tool-name patterns the machine lets through
 * @param renamed the tracker's table of renamed tools, defaulting to the registry's
 */
export function connectorsText(connectors: readonly string[], renamed: RenamedTools = trackerRenamedTools()): string {
  if (connectors.length === 0) return "";
  return `
## Connectors

This machine lets you call the connector tools whose names match ${connectors.map((pattern) => `\`${pattern}\``).join(", ")}. Use them for what your ticket needs, such as reading its parent, the tickets that block it and related work.${renamedText(connectors, renamed)} Every other connector is refused.
`;
}

/**
 * The new names the machine's `connectors` let through, each with what it is limited to, as one sentence, or nothing. A filing tool is not named: the hook refuses it to every run briefed here.
 * @param connectors the tool-name patterns the machine lets through
 * @param renamed the tracker's table of renamed tools
 */
function renamedText(connectors: readonly string[], renamed: RenamedTools): string {
  const patterns = connectors.map((pattern) => new RegExp(pattern));
  const filing = defaultCatalog().plugins.flatMap(({ tooling }) => (tooling.writer === undefined ? [] : [new RegExp(tooling.writer.filingTools)]));
  const names = Object.entries(renamed)
    .filter(([, { as }]) => patterns.some((pattern) => pattern.test(as)) && filing.every((pattern) => !pattern.test(as)))
    .map(([name, { only = {} }]) => `\`${name}\`${Object.entries(only).map(([path, values]) => ` (only with \`${path}\` ${values.join(" or ")})`).join("")}`);
  return names.length === 0 ? "" : ` The tracker's server renamed some of these tools, and the new names are let through too: ${names.join(", ")}.`;
}

/**
 * A description quoted, so its own headings cannot read as the brief's.
 * @param description the ticket's description, as the tracker holds it
 */
export const quoted = (description: string): string => (description.trim() || "(no description)").split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/** When a run ends `nothing-to-file` (HEY-555), and what its reason says. */
export const NOTHING_TO_FILE_RULE = "Write `nothing-to-file` when there is no ticket to write: the defect is already fixed on the default branch, or one existing ticket already asks for all of it. The `reason` names the evidence (the commit, the ticket, what you ran), and `tickets` (optional) the existing tickets that fixed it or ask for it. An open ticket that covers only part of the request is not this: write your ticket and name it under \"Possible duplicates\". `needs-human` is only for a run that could not do its work.";
