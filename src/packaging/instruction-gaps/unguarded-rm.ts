/**
 * HEY-639: the `rm` commands a written instruction gives that could stop an unattended run: a target built from a variable without `${VAR:?}`, or a bare `*`.
 * Only code is read (a span or a fenced block). A span straight after "never" is the counterexample the instruction forbids.
 */
const CODE = /(?<forbidden>\bnever(?:\s+as)?\s+)?(?:```[^\n]*\n(?<fenced>[\s\S]*?)```|`(?<span>[^`\n]+)`)/giv;
/** `rm` where a shell reads a command's name, and its words up to the end of that command. */
const RM = /(?:^|[;&\|\(\{'"]|\b(?:then|do|else|sudo|xargs)\s)[ \t]*rm[ \t]+(?<words>[^;&\|\n]*)/gmv;
const UNGUARDED_EXPANSION = /\$(?!\{\w+:\?)/v;
const BARE_STAR = /(?:^|\s)["']?(?:\.\/)?\*["']?(?:\s|$)/v;

/**
 * Each unguarded `rm` command that `markdown` tells its reader to run, as written.
 * @param markdown an instruction text
 */
export function unguardedRms(markdown: string): string[] {
  const code = markdown.matchAll(CODE).filter((match) => match.groups?.forbidden === undefined).map((match) => match.groups?.fenced ?? match.groups?.span ?? "");
  const commands = code.flatMap((text) => text.matchAll(RM).toArray());
  return commands.filter((command) => isUnguarded(command.groups?.words ?? "")).map((command) => `rm ${command.groups?.words?.trim()}`).toArray();
}

const isUnguarded = (words: string): boolean => UNGUARDED_EXPANSION.test(words) || BARE_STAR.test(words);
