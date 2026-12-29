/** The command line of `review-eval`: the set it names, what it narrows the set to, and the requirement it asks. A refusal is said before anything is read. */
import type { FlagSeams, ParsedRequest, Plan, RequireAsk, TextSink } from "./flags.types.ts";
import type { Requirement } from "./score.types.ts";
import { idOf,SETS } from "./sets.ts";
import type { EvalPr } from "./sets.types.ts";

/** The usage line a refusal says, with the sets it can name. */
export const USAGE = "usage: review-eval --set <name> [--require N/M] [--only agent-org#1243,...] [--jobs N] [--model M] [--effort E]  (each also as --flag=value)\n  sets: " + Object.keys(SETS).join(", ");

/**
 * What the flags ask for, checked in turn: the arguments, the set, and the requirement. A refusal is said and ends the run before anything is read.
 * @param argv what follows the script name
 * @param refusal the seam a refusal is said through
 * @returns the plan, or `null` when a refusal was said
 */
export function planOf(argv: readonly string[], refusal: TextSink): Plan | null {
  const request = requestOf(argv, refusal);
  if (request === null) return null;
  const chosen = chosenOf(request.options, request.set, refusal);
  if (chosen === null) return null;
  const require = request.require;
  if (require !== null && require.of !== chosen.length) {
    refusal(`REFUSED: --require ${require.need}/${require.of} is asked of ${chosen.length} pull request(s); a subset cannot clear a requirement written for the set\n`);
    return null;
  }
  return { options: request.options, require, chosen };
}

/**
 * The flags parsed, with the set they name and the requirement they ask, each checked in turn.
 * @param argv what follows the script name
 * @param refusal the seam a refusal is said through
 * @returns the flags, the set and the requirement, or `null` when a refusal was said
 */
function requestOf(argv: readonly string[], refusal: TextSink): ParsedRequest | null {
  const options = parseArgumentsOf(argv, refusal);
  if (options === null) return null;
  const set = setOf(options, refusal);
  if (set === null) return null;
  const asked = requireOf(options, refusal);
  if (asked === null) return null;
  return { options, set, require: asked.require };
}

/**
 * The flags as options, `--set name` and `--set=name` both, because the row's Acceptance command is written the first way. An unknown or incomplete argument is refused.
 * @param argv what follows the script name
 * @param refusal the seam a refusal is said through
 * @returns the options, or `null` when an argument was refused
 */
function parseArgumentsOf(argv: readonly string[], refusal: TextSink): Map<string, string> | null {
  const options = new Map<string, string>();
  let at: number | null = 0;
  while (at !== null && at < argv.length) at = takeFlag(argv, at, { options, err: refusal });
  return at === null ? null : options;
}

/**
 * Takes the flag at `at` into `options`, with its value after it or in the same argument.
 * @param argv what follows the script name
 * @param at the index of the flag
 * @param seams the flags taken so far, and the seam a refusal is said through
 * @returns the index of the next flag, or `null` when the argument was refused
 */
function takeFlag(argv: readonly string[], at: number, seams: FlagSeams): number | null {
  const { options, err: refusal } = seams;
  const argument = argv[at];
  const found = /^--(set|require|only|jobs|model|effort)(?:=(.*))?$/.exec(argument);
  const value = found === null ? undefined : found[2] ?? argv[at + 1];
  if (found === null || value === undefined) {
    refusal(`REFUSED unknown or incomplete argument: ${argument}\n${USAGE}\n`);
    return null;
  }
  options.set(found[1], value);
  return at + (found[2] === undefined ? 2 : 1);
}

/**
 * The set `--set` names, or `null` when it names none and the refusal is said.
 * @param options the flags as parsed
 * @param refusal the seam a refusal is said through
 * @returns the set, or `null` when it was refused
 */
function setOf(options: Map<string, string>, refusal: TextSink): EvalPr[] | null {
  const name = options.get("set");
  const set = name === undefined ? undefined : SETS[name];
  if (set === undefined) {
    refusal(`REFUSED: --set names no set${name === undefined ? "" : ` called ${name}`}\n${USAGE}\n`);
    return null;
  }
  return [...set];
}

/**
 * The `--require` asked of the run, or `null` when it was refused: its text is parsed, and a malformed one is said and ends the run.
 * @param options the flags as parsed
 * @param refusal the seam a refusal is said through
 * @returns the ask (its `require` is `null` when none was asked), or `null` when it was refused
 */
function requireOf(options: Map<string, string>, refusal: TextSink): RequireAsk | null {
  try {
    return { require: options.has("require") ? parseRequire(options.get("require") as string) : null };
  } catch (error) {
    refusal(`REFUSED: ${(error as Error).message}\n`);
    return null;
  }
}

/**
 * The pull requests `--only` leaves of the set, or `null` when it names none of them and the refusal is said.
 * @param options the flags as parsed
 * @param set the set `--set` named
 * @param refusal the seam a refusal is said through
 * @returns the chosen pull requests, or `null` when it was refused
 */
function chosenOf(options: Map<string, string>, set: EvalPr[], refusal: TextSink): EvalPr[] | null {
  const only = options.get("only")?.split(",").filter(Boolean);
  const chosen = only === undefined ? set : set.filter((pr) => only.includes(idOf(pr)));
  if (chosen.length === 0) {
    refusal(`REFUSED: --only names no pull request of ${options.get("set")}\n`);
    return null;
  }
  return chosen;
}

/**
 * `9/11` is "at least nine of eleven". A refusal throws, so a typo cannot be read as no requirement.
 * @param text the `--require` text, as the flag gave it
 */
export function parseRequire(text: string): Requirement {
  const found = /^(\d+)\/(\d+)$/.exec(text.trim());
  if (found === null) throw new Error(`--require wants N/M, such as 9/11, and got "${text}"`);
  const need = Number(found[1]);
  const of = Number(found[2]);
  if (of === 0 || need > of) throw new Error(`--require ${text} asks for more agreements than there are pull requests`);
  return { need, of };
}
