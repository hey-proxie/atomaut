// @ts-check
/**
 * The refusals of a command by where it STARTS: the board's own commands, which act as the person, and the host's services, which are not a run's to manage.
 */
import { baseName } from "../../shell-reading/shell-handoffs.ts";
import type { Reading } from "../../shell-reading/unread-commands.types.ts";
import type { Refusal } from "../refusal.types.ts";
import { operandAt, startedWords } from "./started-program.ts";
import type { StartedJudge } from "./started-program.types.ts";

/**
 * `atomaut mcp` (A11-467) is the person's: it drives the board with their key. A run may not START it: the launcher (`atomaut mcp` or `agent-org mcp`), `bin.ts mcp`, or its file run by node or tsx, however it is wrapped
 * ({@link startedWords}), in a script a shell or `ssh` is handed too. A command that only NAMES it (a commit message, a pull request title, a grep for it, `git add src/mcp/server.ts`) is let through. Nor may a run call
 * its tools ({@link isBoardMcpTool}). The server also refuses to start under `ATOMAUT_TICKET`; these are the hook's two locks of three.
 *
 * Each refusal here judges the words of each command the shell reader found. Its pattern matches the text, and holds only a command the reader is not sure of (HEY-608).
 */
export const BOARD_MCP_WHY = "atomaut mcp acts with the person's board key, so a run never starts it or calls its tools";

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

/** Whether the reader found a command that `isRefused`, or is not sure of `command` and its text matches `pattern`. A command with too many launchers to unwrap counts as refused. PURE. */
const startsRefused = (pattern: RegExp, isRefused: StartedJudge) =>
  (command: string, { commands, sure }: Reading): boolean =>
    commands.some(({ words }) => {
      const started = startedWords(words);
      return started === null || isRefused(started);
    }) || (!sure && pattern.test(command));

/** The options of node that take the next word. */
const NODE_VALUE_OPTIONS = /^(?:-r|-C|--require|--import|--loader|--experimental-loader|--conditions|--env-file)$/;

const isLauncher = (word: string): boolean => /^(?:atomaut|agent-org)$/.test(baseName(word));

/** Whether the words from a started program run the command `name`: by either launcher, by `bin.ts`, or from the file `file` matches, run directly or as the first operand of node or tsx. Over `ssh` a launcher counts wherever it stands: what `ssh` takes for the program there is not surely read. */
const runsTool = (name: string, file: RegExp): StartedJudge => ([program = "", ...arguments_]) => {
  if (isLauncher(program)) return arguments_[0] === name;
  if (baseName(program) === "ssh") return arguments_.some((word, at) => isLauncher(word) && arguments_[at + 1] === name);
  const isNode = /\b(?:node|tsx)$/.test(baseName(program));
  const [script = "", next] = isNode ? arguments_.slice(operandAt(arguments_, NODE_VALUE_OPTIONS)) : [program, ...arguments_];
  return (baseName(script) === "bin.ts" && next === name) || file.test(script);
};

/**
 * The refusal of a run STARTING one command of the tool, here or on another machine. PURE.
 * @param name The command's name as the launcher takes it, as a pattern source (`mcp`, `ticket:pair`).
 * @param programFile The file that runs the command when node, tsx or the shell starts it directly, as a pattern source.
 * @param why What the refusal says.
 */
const commandRefusal = (name: string, programFile: string, why: string): Refusal => {
  const launcher = String.raw`(?:${BY_PATH}ssh(?:\s+\S+)*?\s+)?(?:\S*\/)?(?:atomaut|agent-org)\s+${name}`;
  const nodeEntry = String.raw`(?:\S*\b(?:node|tsx)\s+(?:-\S+\s+)*)?\S*(?:\bbin\.ts\s+${name}|\b${programFile})`;
  const pattern = new RegExp(String.raw`${COMMAND_START}${WRAPPERS}(?:${launcher}|${nodeEntry})(?=$|[\s;&|)<>\x60])`, "m");
  return { pattern, why, holds: startsRefused(pattern, runsTool(name, new RegExp(String.raw`\b(?:${programFile})$`))) };
};

export const BOARD_MCP_COMMAND_REFUSAL: Refusal = commandRefusal("mcp", String.raw`mcp\/server(?:-cli)?\.ts`, BOARD_MCP_WHY);

/**
 * `atomaut ticket:pair` (HEY-240) reads the board's key itself and prints a code that pairs a browser, or the worker terminal with `--terminal`, as the person. A run may not start it, by either launcher name or from its file, as
 * {@link BOARD_MCP_COMMAND_REFUSAL} says; a commit message or grep that only names it, and `ticket:pair-check`, are let through.
 */
export const BOARD_PAIR_COMMAND_REFUSAL: Refusal = commandRefusal("ticket:pair", String.raw`pair-(?:cli|command)\.ts`,
  "atomaut ticket:pair prints a code that pairs a browser as the person, so a run never starts it");

/** What a run that needs a long-running process does instead of managing a service of the host's (HEY-261). */
const USE_TICKET_PROCESS = "For a long-running process of this ticket use `atomaut process start --name=<name> --limit=<time> -- <command>`, and `atomaut process list|log|restart|stop` for the ones it has";

/** The rest of one command, over lines a backslash joins. */
const SAME_COMMAND = String.raw`(?:\\\n|[^\n;&|])*`;

const SERVICE_VERBS = "start|stop|restart|try-restart|reload|reload-or-restart|try-reload-or-restart|enable|disable|kill|mask|unmask|isolate|set-property|edit";

/** What may stand before a command of a loop or a condition, and what detaches one. */
const SHELL_WORDS = String.raw`(?:(?:do|then|else|if|while|until|!|${BY_PATH}setsid)\s+)*`;

const CHANGES_SERVICE: ReadonlySet<string> = new Set(SERVICE_VERBS.split("|"));

/** Whether the words from a started program, `program` and its `arguments_`, change a service, or make a unit that does not end with its command. */
const doesManageServices: StartedJudge = ([program = "", ...arguments_]) => {
  const name = baseName(program);
  if (name === "systemctl") return arguments_.some((word) => CHANGES_SERVICE.has(word));
  return name === "systemd-run" && !/^(?:--version|--help|-h)$/.test(arguments_[0] ?? "") && !arguments_.includes("--scope");
};

/** The text of a command that manages a service, where a command begins. */
const SERVICE_TEXT = new RegExp(String.raw`${COMMAND_START}${SHELL_WORDS}${WRAPPERS}(?:${BY_PATH}sudo\s+(?:-\S+\s+)*)?(?:[^\s;&|]*\/)?(?:systemctl\b${SAME_COMMAND}\s(?:${SERVICE_VERBS})(?=$|[\s;&|)<>\x60])|systemd-run\b(?!\s+(?:--version|--help|-h)\b|${SAME_COMMAND}\s--scope\b))`, "m");

/** Whether `command`, as `reading` has it, manages a service from this machine: one for another machine is not the refusal's. */
const doesManageLocalServices = (command: string, reading: Reading): boolean =>
  startsRefused(SERVICE_TEXT, doesManageServices)(command, { ...reading, commands: reading.commands.filter(({ remote }) => !remote) });

/**
 * A run may not manage the host's services: `systemctl` with a verb that changes one, and `systemd-run` but for a scope, which ends with its command, each where a command starts it on this machine. A unit a run makes is one it
 * may not stop, and nobody owns it (HEY-261). Reads (`status`, `show`, `list-units`, `cat`) are let through. `atomaut process` calls systemd inside its own program, which this hook does not see.
 */
export const HOST_SERVICE_REFUSAL: Refusal = {
  pattern: SERVICE_TEXT,
  why: `the host's services are not a run's to manage. ${USE_TICKET_PROCESS}`,
  holds: doesManageLocalServices,
};

/** Systemd's own commands, named anywhere in a command: a machine's refusal of one then says what to use instead. */
const NAMES_SYSTEMD = /\bsystemctl\b|\bsystemd-run\b/;

/** The machine's refusals `machine`, as they are said of `command`. PURE. */
export const machineRefusalsOf = (machine: readonly Refusal[], command: string): readonly Refusal[] =>
  (NAMES_SYSTEMD.test(command) ? machine.map((refusal) => ({ ...refusal, why: `${refusal.why}. ${USE_TICKET_PROCESS}` })) : machine);
