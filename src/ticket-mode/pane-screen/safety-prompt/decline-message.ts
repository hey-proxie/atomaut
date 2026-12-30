/** module: what the agent is told when the board answers No to a safety prompt */
import type { ToolWarningText } from "../safety-prompt.types.ts";

/** The warning Claude Code gives for an `rm` on a path built from a variable that could be empty. */
export const EMPTY_VARIABLE_WARNING = /possibly-empty variable/i;
/** The warning Claude Code gives for an `rm` on a path it cannot resolve before the command runs, such as `*` after `cd "$S/x"` (A11-209). */
const UNRESOLVABLE_TARGET_WARNING = /statically-unresolvable target/i;
/** The warning Claude Code gives for a command its bash parser cannot read, such as zsh's `${(f)…}` (A11-509): 2.1.337's wording, and the older one. */
const PARSE_WARNING = /can't be sure it read this command the way the shell will|the shell may read it differently than it was parsed/i;

const GUARD_ADVICE = 'Guard variable paths with ${VAR:?}, for example rm -rf "${DIR:?}/x", run it again that way, and carry on.';
const EXPLICIT_PATH_ADVICE = 'Name an explicit path guarded with ${VAR:?}, for example rm -rf "${S:?}/x", never a bare * after cd, run it again that way, and carry on.';
const PARSE_ADVICE = "Claude Code could not parse the command, so rewrite it in plain bash that zsh also reads, with no zsh-only syntax such as `${(f)…}`, `${=…}`, `*(.)` or `=(…)`: "
  + "read a file list with `xargs -d '\\n' cmd < file` or a `while IFS= read -r` loop, run it again that way, and carry on. "
  + "If the call wrote files with a long heredoc, write them with the Write or Edit tool or in a call of their own, then run the tests in another.";
const SUBAGENT_ADVICE = "Subagents follow the same rules on an unattended run: tell your subagent, or run the command yourself, guarded.";

/**
 * How the message names the main agent's own command. PURE.
 * @param command the main agent's command, or an empty string when none is on screen
 */
const ownCommand = (command: string): string => (command === "" ? "your last command" : `your command \`${command}\``);

/**
 * The one message that tells the agent what was refused and why. A rewrite in plain bash for the parse warning, guard advice for the empty-variable warning, an explicit guarded path for the unresolvable-target one, and "another way"
 * for any other prompt. PURE. The warning is quoted when there is one, and the command is named. A subagent's prompt names the subagent and says it follows the same rules (A11-209).
 * @param given the command, its warning, and the subagent that ran it when one did
 * @param given.command the command the prompt asked about
 * @param given.warning the warning the prompt gave, or an empty string
 * @param given.agent the subagent that ran the command, when one did
 */
export function declineMessage({ command, warning, agent }: ToolWarningText): string {
  const named = agent === undefined ? ownCommand(command) : subagentCommand(command, agent);
  const why = warning === "" ? "." : `: "${warning}".`;
  return `The board answered No to a Claude Code safety prompt on ${named}${why} Nobody answers prompts on an unattended run. ${adviceFor(warning)}${agent === undefined ? "" : ` ${SUBAGENT_ADVICE}`}`;
}

/**
 * How the message names a command one of the main agent's subagents ran. PURE.
 * @param command the command, or an empty string when none is on screen
 * @param agent the subagent's name
 */
function subagentCommand(command: string, agent: string): string {
  const ranBy = `your \`${agent}\` subagent ran`;
  return command === "" ? `the last command ${ranBy}` : `the command \`${command}\` that ${ranBy}`;
}

/**
 * The advice for the warning: rewrite in plain bash a command that could not be parsed, guard a path that could be empty, name an explicit path where one cannot be resolved, and "another
 * way" for any other prompt. PURE.
 * @param warning the warning the prompt gave
 */
function adviceFor(warning: string): string {
  if (PARSE_WARNING.test(warning)) return PARSE_ADVICE;
  if (EMPTY_VARIABLE_WARNING.test(warning)) return GUARD_ADVICE;
  return UNRESOLVABLE_TARGET_WARNING.test(warning) ? EXPLICIT_PATH_ADVICE : "Do it another way that raises no prompt, and carry on.";
}
