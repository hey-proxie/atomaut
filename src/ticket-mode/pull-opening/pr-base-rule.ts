/**
 * A TICKET RUN'S PULL REQUEST IS BASED ON THE REPOSITORY'S DEFAULT BRANCH (HEY-184). A pull request based on another run's branch is a stack to GitHub, which
 * refuses to auto-merge the bottom one ("Auto-merge is not supported for stacked pull requests") and will not let its base change, so both sat approved and unmerged.
 * `pr:open` and the worker's hook both ask this rule. It imports only the base rule's leaf, so the hook does not load `pr-open.ts`.
 *
 * @module
 */
import { baseFrom, ORIGIN_HEAD_ARGS } from "../../lib/git/diff-base.ts";
import type { GitSync } from "./index.types.ts";
import type { DefaultBranchReader } from "./pr-base-rule.types.ts";

/** The default branch of the tree `git` reads (`origin/HEAD`), else `main`, the only branch accepted when the default cannot be read. */
export function defaultBranchOf(git: GitSync): string {
  try {
    return defaultBranchFrom(git(ORIGIN_HEAD_ARGS));
  } catch {
    return defaultBranchFrom(null);
  }
}

/** The default branch `origin/HEAD` names (`originHead`, null when it could not be read), else `main`. PURE. */
export function defaultBranchFrom(originHead: string | null): string {
  return baseFrom(null, originHead).replace(/^origin\//, "");
}

/**
 * THE RULE AS THE HOOK ASKS IT, of a whole Bash `command`: a pull request create or edit whose `--base`/`-B` is not the default branch is refused, with the reason, and
 * every other command is let through. A create with no `--base` is allowed, because GitHub uses the default branch.
 * @param command the Bash command
 * @param defaultBranch reads the default branch, which starts a `git`: asked only once a pull request command names a base, and not for a `-B` in some path
 */
export function commandBaseRefusal(command: string, defaultBranch: DefaultBranchReader): string | null {
  const refusals = simpleCommandsOf(command).map((words) => refusalOfWords(words, defaultBranch));
  return refusals.find((refusal) => refusal !== null) ?? null;
}

/** The refusal of one simple command's `words`, when it is a pull request create or edit based on a branch other than the one `defaultBranch` reads, else null. */
function refusalOfWords(words: readonly string[], defaultBranch: DefaultBranchReader): string | null {
  const gh = words.findIndex((word) => /^gh$/.test(word));
  const at = gh === -1 ? -1 : words.findIndex((word, index) => index > gh && word === "pr" && ["create", "edit"].includes(words[index + 1]));
  const named = at < 0 ? null : namedBaseOf(words.slice(at + 2));
  return named === null ? null : baseRefusal(named, defaultBranch());
}

/**
 * THE REFUSAL of a `named` `--base` that is not `defaultBranch`, or null. A run that names no base opens on the default branch, so null is "go on". The text says what to do: rebase onto the
 * default branch, open again with no `--base`, and, when the work needs another run's unmerged change, wait for that pull request. PURE.
 */
export function baseRefusal(named: string | null, defaultBranch: string): string | null {
  if (named === null || named === defaultBranch) return null;
  return `a ticket run's pull request is based on the default branch \`${defaultBranch}\`, not \`${named}\`: GitHub treats a pull request based on another branch as a stack and will not auto-merge it (HEY-184). `
    + `Rebase onto it (\`git fetch origin && git rebase origin/${defaultBranch}\`) and open the pull request again with no \`--base\`. If the work needs another run's unmerged change, `
    + "end the round with a `working` outcome that waits on that pull request (`\"waitingOn\": [{ \"pullRequest\": \"<url>\" }]`) and open yours after it merges.";
}

/**
 * The branch `--base`/`-B` names in the `commandArguments` (`--base x`, `--base=x`, `-B x`, `-Bx`, `-B=x`), the last one when it is named twice as `gh` reads it, or null when none is named. PURE.
 * @param commandArguments the words after `gh pr create` or `gh pr edit`
 */
export function namedBaseOf(commandArguments: readonly string[]): string | null {
  const named = commandArguments.flatMap((argument, index) => ([argument === "--base" || argument === "-B" ? commandArguments[index + 1] ?? null : /^(?:--base=|-B=?)(.+)$/.exec(argument)?.[1] ?? null]));
  return named.findLast((base) => base !== null) ?? null;
}

/** A word of a command, quotes and escapes kept, or one of the characters that end a simple command. */
const WORD_OR_BREAK = /(?:[^\s;&|"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+|[;&|\n]/g;

/** A quoted or escaped part of a word. */
const QUOTED_PART = /"((?:[^"\\]|\\.)*)"|'([^']*)'|\\(.)/g;

/** The `token` as the shell reads it: its quotes and escapes removed. PURE. */
const unquoted = (token: string): string => token.replaceAll(QUOTED_PART, (...part: string[]) => part[1] ?? part[2] ?? part[3] ?? "");

/** The `command` split into words, quotes removed, and into the simple commands that `;`, `&`, `|` and a newline separate. Quoted text, a body say, is never read as a flag. PURE. */
function simpleCommandsOf(command: string): string[][] {
  return splitOnBreaks(command.match(WORD_OR_BREAK) ?? []);
}

/** The words of each simple command in `tokens`, quotes removed, which a `;`, `&`, `|` or newline token separates. PURE. */
function splitOnBreaks(tokens: string[]): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  for (const token of tokens) {
    if (/^[;&|\n]$/.test(token)) {
      commands.push(words);
      words = [];
    } else words.push(unquoted(token));
  }
  commands.push(words);
  return commands.filter((simple) => simple.length > 0);
}
