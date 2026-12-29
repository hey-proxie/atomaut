/** module: the box a tool asks about: its command, the warning under it, and the subagent that raised it */
import { isFrame } from "../../../sessions/pane-dialog-read.ts";
import type { Block, BlockState, TakeLine, ToolBox, ToolWarning } from "../safety-prompt.types.ts";
import { takeNotice } from "./notice.ts";

/** The longest command quoted: a pasted script is cut. */
const COMMAND_CHARS = 200;

/**
 * The heading of the box a tool asks about: `Bash command`, `Edit file`. The command is under it. A subagent's tool call adds ` · from the <name> agent`, and `<name>` is kept.
 * Claude Code 2.1.348 draws `ctrl+x r to report unwanted prompt` at the right of a background agent's heading (HEY-139).
 */
const TOOL_HEADING = /^(?:Bash command|(?:Edit|Create|Write|Read|Update|Delete) files?|Fetch|Web fetch|Web search|Tool use)(?: · from the (.+?) agent)?(?:\s+ctrl\+x r to report unwanted prompt)?$/i;
/** A line that is only a dashed rule, which 2.1.310 draws above and below the command. */
export const RULE = /^[╌╍┄┅┈┉╎╏\s]+$/;

/** The heading whose command may hold blank lines, so it runs to the rule that closes it. Another tool's is one block: an edit's blank diff line must not make the diff its command. */
const COMMAND_HEADING = /^Bash command\b/i;

export const squeeze = (lines: readonly string[]): string => lines.join(" ").replaceAll(/\s+/g, " ").trim().slice(0, COMMAND_CHARS);

/**
 * The command and the warning of a prompt, and the subagent that raised it, from the lines `above` the question and the lines of its paragraph before it, `preface`. The command is the block under the
 * tool's heading, and the warning is the text between it and the question: the blocks after the command, and `preface`. A pane whose heading is not on screen has no command to name: the block nearest the question stands for it,
 * with no warning. `boxed` is whether the heading is the top of a box drawn with a dashed rule under it, which is what makes a bare `No` a safety prompt's.
 * @param above the lines above the question
 * @param preface the lines of the question's paragraph before it
 */
export function whatIsAsked(above: readonly string[], preface: readonly string[]): ToolWarning {
  const blocks = blocksOf(above);
  const box = toolBox(blocks);
  if (box === null) return { command: squeeze(blocks.at(-1)?.lines ?? []), warning: squeeze(preface), boxed: false };
  const { after, ...what } = box;
  const warned = takeNotice([...after, ...preface]).rest;
  return { ...what, warning: squeeze(warned) };
}

/**
 * The box under the last tool heading among `blocks`, or null when no heading is on screen. 2.1.310 puts a description under the heading, closed by a dashed rule, and the command between two
 * rules: then the description is not the command, and what lies between the rules is: every block of it for a Bash command, which may hold blank lines (HEY-139). One rule only closes the command itself.
 * @param blocks the blocks of the lines above the question
 */
export function toolBox(blocks: readonly Block[]): ToolBox | null {
  const heading = blocks.findLastIndex((block) => TOOL_HEADING.test(block.lines[0]));
  if (heading === -1) return null;
  const beside = blocks[heading].lines.slice(1);
  const boxed = blocks[heading].ruled;
  const closing = closingRule(blocks, heading);
  const isInline = closing < 0 && beside.length > 0;
  const last = isInline ? heading : Math.max(closing, heading + 1);
  const command = isInline ? beside : blocks.slice(heading + 1, last + 1).flatMap((block) => block.lines);
  const agent = TOOL_HEADING.exec(blocks[heading].lines[0])?.[1];
  return { command: squeeze(command), after: blocks.slice(last + 1).flatMap((block) => block.lines), boxed, ...(agent !== undefined && { agent }) };
}

/**
 * Which of `blocks` the second dashed rule of the box headed at `heading` closes: the end of its command. -1 when the box has not both rules. PURE.
 * @param blocks the blocks of the lines above the question
 * @param heading the index of the tool heading's block
 */
function closingRule(blocks: readonly Block[], heading: number): number {
  if (!blocks[heading].ruled) return -1;
  const reach = COMMAND_HEADING.test(blocks[heading].lines[0]) ? blocks.length : heading + 2;
  return blocks.slice(0, reach).findIndex((block, at) => at > heading && block.ruled);
}

/**
 * The lines above the question in blocks, nearest the question last. The block a dashed rule here would close is the last one with lines, while at most one blank line has followed it.
 * @param above the lines above the question
 */
export function blocksOf(above: readonly string[]): Block[] {
  const blocks: Block[] = [{ lines: [], ruled: false }];
  let open: Block | undefined;
  let blanks = 0;
  for (const line of above) {
    if (open !== undefined && blanks <= 1 && RULE.test(line)) open.ruled = true;
    ({ open, blanks } = takeBlockLine({ blocks, line, open, blanks }));
  }
  return blocks.filter((block) => block.lines.length > 0);
}

function takeBlockLine({ blocks, line, open, blanks }: TakeLine): BlockState {
  if (line === "" || isFrame(line) || RULE.test(line)) blocks.push({ lines: [], ruled: false });
  else blocks.at(-1)?.lines.push(line);
  const current = blocks.at(-1);
  return { open: line === "" ? open : (current !== undefined && current.lines.length > 0 ? current : undefined), blanks: line === "" ? blanks + 1 : 0 };
}
