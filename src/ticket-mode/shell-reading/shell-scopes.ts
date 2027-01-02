/**
 * Which stretches of a script run in a shell of their own, so that a `cd` or an assignment in one reaches nothing after it (HEY-482): each part of a pipeline and each background job, a compound
 * command among them as a whole, and the body of a function, which being defined runs nothing. Parentheses and substitutions are the reader's own to see.
 *
 * @module
 */
import { OPENERS } from "./shell-handoffs.ts";
import type { Compounds, Groups, Pairing, Scopes, Span, Standing } from "./shell-scopes.types.ts";
import type { ShellCommand, ShellScript } from "./shell-script.types.ts";

/** The words that end a compound command. */
export const CLOSERS: ReadonlySet<string> = new Set(["}", "done", "fi", "esac"]);
/** The words that open a compound command. */
export const GROUP_OPENERS: ReadonlySet<string> = new Set(["{", "if", "for", "while", "until", "case"]);

/** Where the shells of `script` start and end, by the place of each step, and where its directory turns uncertain. PURE. */
export function scopesOf(script: ShellScript): Scopes {
  const groups = groupsOf(script);
  const openers = new Map([...groups].map(([first, last]) => [last, first]));
  const functions = script.flatMap((_, at) => definitionAt(script, at, groups));
  const spans = [...functions, ...script.flatMap((step, at) => apartAt({ step, next: script[at + 1], at }, { groups, openers }))];
  return { opening: placed(spans, "first"), closing: placed(spans, "last"), uncertain: uncertainEndsOf(script, groups), patternEnds: patternEndsOf(script) };
}

/** The `spans` under the place of their `end`. */
function placed(spans: readonly Span[], end: "first" | "last"): ReadonlyMap<number, readonly Span[]> {
  return Map.groupBy(spans, (span) => span[end]);
}

/**
 * The places of each `)` in `script` that ends a pattern of a `case`: one no `(` between the `case` and its `esac` opened, so it closes no shell. Each `case` is paired with its `esac` here, not by
 * {@link groupsOf}, where a `for` over a word spelled `case` opens one and a pattern spelled `done` ends one.
 */
function patternEndsOf(script: ShellScript): ReadonlySet<number> {
  const ends = new Set<number>();
  for (const stretch of casesOf(script)) addUnopened(script, stretch, ends);
  return ends;
}

/** The places of each `case` of `script` and of its `esac`, an inner one before the one around it: that one must not count the inner patterns' `)` as closing a `(` of its own. */
function casesOf(script: ShellScript): (readonly [number, number])[] {
  const open: number[] = [];
  return script.flatMap((step, at) => {
    if (typeof step === "string") return [];
    if (isCaseHead(step)) open.push(at);
    const first = step.words[0] === "esac" ? open.pop() : undefined;
    return first === undefined ? [] : [[first, at] as const];
  });
}

/** Whether the command of `words` opens a `case` that a later command ends: `case WORD in`, after nothing but words that open a command. */
export function isCaseHead({ words }: ShellCommand): boolean {
  const at = words.indexOf("case");
  return at !== -1 && words[at + 2] === "in" && words[at + 3] !== "esac" && words.slice(0, at).every(isLeading);
}

/** Add to `ends` the place of each `)` from `first` to `last` of `script` that no `(` between them opened, passing over those already there. */
function addUnopened(script: ShellScript, [first, last]: readonly [number, number], ends: Set<number>): void {
  const opened: number[] = [];
  for (let at = first; at <= last; at += 1) {
    if (script[at] === "(") opened.push(at);
    else if (script[at] === ")" && !ends.has(at) && opened.pop() === undefined) ends.add(at);
  }
}

/** The words of a compound command whose body may not run. */
const BRANCHING: ReadonlySet<string> = new Set(["if", "case", "while", "until"]);

/** The places in `script` where one of its `groups` that may not have run its body ends, and that body holds a `cd`: the directory after it cannot be told. */
function uncertainEndsOf(script: ShellScript, groups: Groups): ReadonlySet<number> {
  const movesBefore = [0];
  for (const step of script) movesBefore.push((movesBefore.at(-1) as number) + Number(doesMove(step)));
  const uncertain = [...groups].filter(([first, last]) => isBranching(script[first] as ShellCommand) && movesBefore[last] > movesBefore[first]);
  return new Set(uncertain.map(([, last]) => last));
}

const isBranching = ({ words }: ShellCommand): boolean => words.some((word) => BRANCHING.has(word));

const doesMove = (step: ShellScript[number]): boolean => typeof step !== "string" && step.words.some((word) => ["cd", "pushd", "popd"].includes(word));

/** The place of each compound command's last step under that of its first, in `script`. */
function groupsOf(script: ShellScript): Groups {
  const open: number[] = [];
  const groups = new Map<number, number>();
  for (const [at, step] of script.entries()) if (typeof step !== "string") pair(step, at, { open, groups });
  return groups;
}

/** Open in `open` what the command of `words` at `at` opens, and pair in `groups` what it closes. */
function pair({ words }: ShellCommand, at: number, { open, groups }: Pairing): void {
  for (let count = openedBy(words); count > 0; count -= 1) open.push(at);
  const first = CLOSERS.has(words[0]) ? open.pop() : undefined;
  if (first !== undefined) groups.set(first, at);
}

/** How many compound commands the leading `words` of a command open. */
function openedBy(words: readonly string[]): number {
  let count = 0;
  for (let at = words[0] === "function" ? 2 : 0; isLeading(words[at]); at += 1) count += Number(GROUP_OPENERS.has(words[at]));
  return count;
}

const isLeading = (word = ""): boolean => OPENERS.has(word) || GROUP_OPENERS.has(word);

/** The pipeline part or background job the `step` stands for, `at` its place among the `groups` and their `openers`, and `next` the step after it: a command, or the whole compound command it opens or closes. */
function apartAt({ step, next, at }: Standing, { groups, openers }: Compounds): Span[] {
  if (typeof step === "string") return [];
  const last = step.piped === true ? groups.get(at) : undefined;
  if (last !== undefined) return [{ first: at, last }];
  if (!isApart(step, next)) return [];
  return [{ first: openers.get(at) ?? at, last: at }];
}

const isApart = ({ piped, background }: ShellCommand, next: ShellScript[number] | undefined): boolean => (piped ?? background) === true || (typeof next === "object" && next.piped === true);

/** The function `script` defines at `at`, as `name() {` or `function name {`, its span that of its body among the `groups`. A body in parentheses is a subshell already. */
function definitionAt(script: ShellScript, at: number, groups: Groups): Span[] {
  const step = script[at];
  if (typeof step === "string") return [];
  const isKeyword = step.words[0] === "function";
  const isNamed = script[at + 1] === "(" && script[at + 2] === ")";
  const first = isKeyword && !isNamed ? at : at + 3;
  const last = isKeyword || isNamed ? groups.get(first) : undefined;
  return last === undefined ? [] : [{ first, last, name: isKeyword ? step.words[1] : step.words.at(-1) }];
}
