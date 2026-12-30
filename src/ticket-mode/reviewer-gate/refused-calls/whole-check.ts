/**
 * The rule that refuses a reviewer the project's whole check before it starts (HEY-559): CI runs every suite on the same head, and the run is a suite, which holds cores and memory other suites wait for. Only the `check:changed` script
 * and its file are refused; the full test and lint scripts and a named test file are not, since in another repository one of them can be the acceptance command. A command is read as the wide-search rule reads it
 * (`shell-reading/`), so a `cd`, a pipe or a `bash -c` changes nothing, text that only mentions the check is none, and what cannot be read is allowed.
 *
 * @module
 */
import { followCommands } from "../../shell-reading/git-commands.ts";
import { baseName } from "../../shell-reading/shell-handoffs.ts";
import { programRun } from "../../wide-search/wide-search.ts";

const SCRIPT = "check:changed";
const SCRIPT_FILE = /(?:^|\/)scripts\/check-changed\.ts$/;
/** A command whose text holds neither needs no reading. */
const NAMES_CHECK = /check[:-]changed/;
/** `--plan` prints what would run and runs nothing. */
const PLAN = "--plan";
const PACKAGE_MANAGERS: ReadonlySet<string> = new Set(["npm", "pnpm", "yarn"]);
const RUN_WORDS: ReadonlySet<string> = new Set(["run", "run-script"]);
/** The options of a package manager or of node that take the next word as their value. */
const VALUE_OPTIONS = /^(?:-C|-F|-w|-r|--dir|--prefix|--filter|--workspace|--cwd|--import|--require|--loader|--env-file|--conditions)$/;

const REFUSAL = "refused, because this is the project's whole check: CI runs every suite on this head, and the run would hold cores and memory that other suites wait for. "
  + "Run the acceptance command, the tests of the changed files by name, and a mutation of the changed lines; read the pull request's checks for the rest. `-- --plan` is allowed.";

/** Why the shell `command` is refused to a reviewer, or undefined when it may run. */
export function wholeCheckRefusal(command: string): string | undefined {
  if (!NAMES_CHECK.test(command.replaceAll(/\\\n|["'\\]/g, ""))) return undefined;
  let isRefused = false;
  followCommands(command, {
    command: (shell, _upstream, place) => { isRefused ||= !place.remote && doesRunWholeCheck(shell.words); },
    script: () => {}, gaveUp: () => {}, enter: () => {}, leave: () => {}, called: () => {}, moved: () => {},
  });
  return isRefused ? REFUSAL : undefined;
}

/** Whether the command of `words` runs the whole check. PURE. */
function doesRunWholeCheck(words: readonly string[]): boolean {
  const program = programRun(words);
  if (program === undefined) return false;
  const name = baseName(program[0]);
  const rest = program.slice(1);
  if (PACKAGE_MANAGERS.has(name)) return doesRunScript(name, rest);
  if (name !== "node") return false;
  const [file, ...given] = fromOperand(rest);
  return file !== undefined && SCRIPT_FILE.test(file) && !given.includes(PLAN);
}

/** Whether the package manager `name`, given `arguments_`, runs the check's script. `npm` starts a script only after `run`, and keeps for itself an option before `--`. PURE. */
function doesRunScript(name: string, arguments_: readonly string[]): boolean {
  const [first, ...after] = fromOperand(arguments_);
  const isRun = RUN_WORDS.has(first ?? "");
  if (name === "npm" && !isRun) return false;
  const [script, ...given] = isRun ? fromOperand(after) : [first, ...after];
  const passed = name === "npm" ? given.slice(given.includes("--") ? given.indexOf("--") : given.length) : given;
  return script === SCRIPT && !passed.includes(PLAN);
}

/** `arguments_` from the first that is neither an option nor the value of one. PURE. */
function fromOperand(arguments_: readonly string[]): readonly string[] {
  let next = 0;
  while (next < arguments_.length && arguments_[next].startsWith("-")) next += VALUE_OPTIONS.test(arguments_[next]) ? 2 : 1;
  return arguments_.slice(next);
}
