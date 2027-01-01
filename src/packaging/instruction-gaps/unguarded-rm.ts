/**
 * HEY-639: the `rm` commands a written instruction gives that could stop an unattended run: a target built from a variable without `${VAR:?}`, or a bare `*`.
 * Only code is read (a span or a fenced block). Code straight after "never" or "never as" is the counterexample the instruction forbids; one forbidden in other words is found too.
 */
const CODE = /(?<forbidden>\bnever(?:\s+as)?\s+)?(?:(?<fence>```|~~~)[^\n]*\n(?<fenced>[\s\S]*?)\k<fence>|`(?<span>[^`\n]+)`)/giv;
/** `rm` where a shell reads a command's name, and its words up to the end of that command or a comment. */
const RM = /(?:^|\(|\{|&|\||;|\b(?:then|do|else|sudo|xargs)\s|-exec\s|\btrap\s+['"])[ \t]*(?:\/bin\/)?rm[ \t]+(?<words>(?:(?![ \t]#|&|\||;|\n).)*)/gmv;
const CONTINUED_LINE = /\\\n/gv;
const UNGUARDED_EXPANSION = /\$(?!\{\w+:\?)/v;
const BARE_STAR = /(?:^|\s)["']?(?:\.\/)?\*["']?(?:\s|$)/v;

/**
 * Each unguarded `rm` command that `markdown` tells its reader to run, as written.
 * @param markdown an instruction text
 */
export function unguardedRms(markdown: string): string[] {
  const code = markdown.matchAll(CODE).filter((match) => match.groups?.forbidden === undefined).map((match) => match.groups?.fenced ?? match.groups?.span ?? "");
  const commands = code.flatMap((text) => text.replaceAll(CONTINUED_LINE, " ").matchAll(RM).toArray());
  return commands.map((command) => command.groups?.words?.trim() ?? "").filter(isUnguarded).map((words) => `rm ${words}`).toArray();
}

const isUnguarded = (words: string): boolean => UNGUARDED_EXPANSION.test(words) || BARE_STAR.test(words);
