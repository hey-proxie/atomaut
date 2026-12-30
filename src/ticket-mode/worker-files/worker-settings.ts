// @ts-check

/**
 * The worker settings: the settings file a worker runs under, the flags it starts with, and the host's programs a worker may not write.
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { trackerRenamedTools } from "../../plugins/registry.ts";
import { newNamesOf } from "../../plugins/renamed-tools.ts";
import { statusLineSetting } from "../claude-limits/status-line.ts";
import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";
import type { HookSettingsInput, ModelChoice, WorkerHooks, WorkerSettingsFile,WorkerSettingsInput } from "./worker-settings.types.ts";

/** The script that closes a command's standard input (HEY-430). */
const CLOSED_INPUT_SCRIPT = fileURLToPath(new URL("closed-input.sh", import.meta.url));

/** The script that moves a command's shell into its run's group for bare commands (HEY-612). */
const COMMANDS_GROUP_SCRIPT = fileURLToPath(new URL("commands-group.sh", import.meta.url));

/**
 * A SessionStart hook that adds `script` to what Claude Code runs before each Bash command.
 * @param script the path of the script
 */
const environmentHook = (script: string) => ({ type: "command", command: "sh", args: ["-c", 'if [ -n "${CLAUDE_ENV_FILE:-}" ]; then cat "$1" >> "$CLAUDE_ENV_FILE"; fi', "sh", script], timeout: 30 });

/**
 * At a session's start, the script is added to the file Claude Code gives this hook, which it runs before each Bash command. The settings name no `CLAUDE_ENV_FILE` of their own, so one the host's
 * environment or the person's settings name still runs.
 */
const CLOSE_INPUT_HOOK = environmentHook(CLOSED_INPUT_SCRIPT);
const COMMANDS_GROUP_HOOK = environmentHook(COMMANDS_GROUP_SCRIPT);

/** The host's programs a worker may not write, by name in its bin directory: the routing `gh` and the launcher `atomaut`. Their writers are the host's (`host:install`). */
export const PROTECTED_PROGRAMS = ["gh", "atomaut"] as const;
/**
 * The bin directory the installer uses when `host.json` names none.
 * @param home the user's home directory, which the default bin directory is under
 */
export const defaultBinDirectory = (home: string): string => join(home, ".local", "bin");
/**
 * The paths of the host's protected programs in `binDirectory`.
 * @param binDirectory the bin directory the protected programs are installed in
 */
export const protectedPaths = (binDirectory: string): string[] => PROTECTED_PROGRAMS.map((name) => join(binDirectory, name));

/**
 * The ticket folder's `.claude/settings.local.json`. `readDirs` are the person's repositories, which the worker reads but never changes.
 * `plugins` are enabled here because a worker starts in the ticket's folder, where no project settings of the person's apply. A new-ticket run
 * (`writer`, the tracker's create tool, under its old name and any `renamed` one) also records each ticket it creates, as the creation returns (`ticket:hook post-tool-use`), so the board can check its outcome. Any other run records, the same way, the pull request a Bash command of its own opens.
 * A SessionStart hook closes the standard input of each Bash command, a subagent's too (HEY-430), and another moves its shell into the run's group for bare commands (HEY-612). The status line prints nothing and keeps what Claude Code says of the allowance in the ticket's folder (HEY-497).
 * The rules live in this file, not only in flags: a session herdr restores after its own restart runs as a bare `claude --resume`, which keeps none of the flags, so the permission mode, the model and the hooks are read from this file again; the flags repeat them for the first start.
 * @param given the settings' inputs, as one object
 * @param given.model the model the worker runs on
 * @param given.ticketDir the ticket's own folder, where the settings file is written
 * @param given.readDirs the person's repositories, which the worker reads but never changes
 * @param given.hook the hook command the settings file names
 * @param given.plugins the plugins enabled for the worker
 * @param given.writer the tracker's create tool, for a new-ticket run, or none for any other run
 * @param given.renamed the tracker's tool names, under their old and new names
 */
export function workerSettings({ model, ticketDir, readDirs, hook, plugins = [], writer, renamed = trackerRenamedTools() }: WorkerSettingsInput): WorkerSettingsFile {
  return {
    autoMemoryEnabled: false,
    model,
    permissions: { defaultMode: "bypassPermissions", additionalDirectories: [ticketDir, ...readDirs] },
    ...(plugins.length > 0 && { enabledPlugins: Object.fromEntries(plugins.map((plugin) => [plugin, true])) }),
    statusLine: statusLineSetting(ticketDir),
    hooks: workerHooks({ hook, ticketDir, writer: writer ?? null, renamed }),
  };
}

function workerHooks({ hook, ticketDir, writer, renamed }: HookSettingsInput): WorkerHooks {
  const command = (event: string) => ({ type: "command", command: hook.node, args: [hook.bin, "ticket:hook", event, ticketDir], timeout: 30 });
  return {
    SessionStart: [{ hooks: [CLOSE_INPUT_HOOK, COMMANDS_GROUP_HOOK] }],
    Stop: [{ hooks: [command("stop")] }],
    PreToolUse: [{ matcher: "*", hooks: [command("pre-tool-use")] }],
    PostToolUse: [{ matcher: writer === null ? "Bash" : [writer.createTool, ...newNamesOf(writer.createTool, renamed)].join("|"), hooks: [command("post-tool-use")] }],
  };
}

/**
 * The flags after the first prompt. `resume` is a Claude session to continue, the worker's own conversation, rather than a new one. `hostFile` is the host file the run is handed.
 * `--disallowedTools` is last, so a list never swallows a flag after it.
 * @param given the flags' inputs, as one object
 * @param given.name the run's name
 * @param given.model the model the worker runs on
 * @param given.effort the effort level the worker runs at
 * @param given.addDirs the directories the worker may add
 * @param given.resume the Claude session to continue, or undefined for a new one
 * @param given.hostFile the host file the run is handed, when it is
 */
export function workerFlags({ name, model, effort, addDirs, resume, hostFile }: ModelChoice): string[] {
  return [...(resume ? ["--resume", resume] : []), "--model", model, "--effort", effort, "--name", name, ...addDirs.flatMap((directory) => ["--add-dir", directory]),
    ...hostFileSettings(hostFile), "--dangerously-skip-permissions", "--disallowedTools", "AskUserQuestion"];
}

/**
 * The board's host file `hostFile`, set in Claude Code's own settings for the run (HEY-258): it wins over the `ATOMAUT_HOST` the pane inherits from a herdr server, which a restart is needed to change. None
 * without a host file. PURE.
 */
const hostFileSettings = (hostFile: string | undefined): string[] => (hostFile === undefined ? [] : ["--settings", JSON.stringify({ env: { [HOST_FILE_ENV]: hostFile } })]);
